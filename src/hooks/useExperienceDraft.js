// src/hooks/useExperienceDraft.js
// The Experience settings on screen, and the version of the storefront draft
// they were made from.
//
// The settings share one row with the storefront page, so its updatedAt moves
// whenever either is saved. A save names the version its settings were LOADED
// with (never one read just before saving, which would hide another editor's
// change), and the server refuses it when the draft has moved on. Then the
// settings are read again: when only the page was saved meanwhile, the save
// goes on top of that version; when the settings differ, nothing is sent and
// the merchant chooses. What is on screen is never replaced while it holds
// changes the server has not confirmed.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isDraftConflict } from '@/hooks/useStorefront';
import { experienceToSend, sameExperience as same } from '@/lib/storefrontPresentation';
import { stylingKept } from '@/lib/storefrontStyling';
import { componentsKept, cornerProblem } from '@/lib/storefrontComponents';
import { WELCOME_DEFAULTS, validPlacement, validWelcome, welcomeKept } from '@/lib/storefrontWelcome';
import { supportsWelcome } from '@/components/storefront/WelcomeServices';
import { toast } from '@/lib/toast';

const SAVED = 'Saved as a storefront draft. Publish your storefront from Storefront Editor to make this experience live.';
const PARTLY_SAVED = 'Earlier changes saved. Save again to include your latest changes.';
const ATTEMPTS = 3;

// Earlier servers can drop settings they do not recognise.
const LAYOUT_REFUSED = 'Your other settings were saved, but Azaman did not keep the storefront layout. It is still on this page and is not saved.';
const layoutKept = (sent, saved) => !sent.presentation || same({ presentation: sent.presentation }, { presentation: saved.presentation });

const STYLING_REFUSED = 'Your other settings were saved, but Azaman did not keep your detail styling. It is still on this page and is not saved.';
const COMPONENTS_REFUSED = 'Your other settings were saved, but Azaman did not keep your storefront components. They are still on this page and are not saved.';

// Missing and previously disabled welcomes use the same style as a new business.
// Normalize reads only. A successful write must still confirm the exact style.
function withWelcome(answer) {
  const blueprint = answer?.blueprint;
  if (!blueprint || blueprint.welcome != null || !supportsWelcome(answer.category?.trim().toUpperCase())) return answer;
  return { ...answer, blueprint: { ...blueprint, welcome: WELCOME_DEFAULTS } };
}

/** `answer` is what GET /me/experience last returned, cached under `queryKey`. */
export function useExperienceDraft({ api, queryKey, answer: response }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(null);
  // The settings as the server last confirmed them: { blueprint, draftUpdatedAt }.
  const [base, setBase] = useState(null);
  // Newer settings of somebody else's, while the changes on screen are unsaved.
  const [conflict, setConflict] = useState(null);
  const [message, setMessage] = useState('');
  const [refused, setRefused] = useState('');
  const edits = useRef(0);
  const saving = useRef(false);
  const left = useRef(false);
  // Settings sent whose answer never came: found on the server, they are ours.
  const unanswered = useRef(null);

  useEffect(() => {
    left.current = false;
    return () => { left.current = true; };
  }, []);

  const ours = (blueprint, from) => same(blueprint, from.blueprint)
    || (unanswered.current !== null && same(blueprint, unanswered.current));

  // A read arrived (the first one, or a later refresh).
  useEffect(() => {
    const answer = withWelcome(response);
    if (!answer?.blueprint || saving.current) return;
    if (!base || same(draft, base.blueprint) || same(draft, answer.blueprint)) {
      setBase(answer);
      setDraft(answer.blueprint);
      setConflict(null);
    } else if (ours(answer.blueprint, base)) {
      setBase(answer);
      setConflict(null);
    } else {
      setConflict(answer);
    }
  }, [response]);

  const remember = ({ blueprint, draftUpdatedAt }) => queryClient.setQueryData(queryKey,
    (current) => (current ? { ...current, blueprint, draftUpdatedAt } : current));
  // A read sent before the save answers with the settings from before it.
  const dropReads = () => queryClient.cancelQueries({ queryKey, exact: true });

  const saveMutation = useMutation({
    mutationFn: async ({ blueprint, from }) => {
      await dropReads();
      let version = from.draftUpdatedAt;
      for (let attempt = 1; ; attempt += 1) {
        try {
          const saved = await api.saveExperience(blueprint, version);
          if (!saved?.blueprint || !saved.draftUpdatedAt) {
            throw new Error('Azaman could not confirm this save. Your changes are still here. Save again to check.');
          }
          return { saved };
        } catch (err) {
          if (!isDraftConflict(err)) throw err;
          let newer;
          try {
            newer = withWelcome(await api.getExperience());
          } catch (readError) {
            throw new Error(`The storefront was changed elsewhere, so nothing was saved, and its newer version could not be loaded (${readError?.message || 'unknown error'}). Your changes are still here: save again.`);
          }
          if (same(newer.blueprint, blueprint)) return { saved: newer };
          if (!ours(newer.blueprint, from)) return { newer };
          if (attempt === ATTEMPTS) throw new Error('The storefront keeps being changed elsewhere, so nothing was saved. Your changes are still here: save again.');
          version = newer.draftUpdatedAt;
        }
      }
    },
    onSuccess: async ({ saved, newer }, { revision, blueprint: sent, from }) => {
      await dropReads();
      unanswered.current = null;
      remember(saved || newer);
      if (newer) {
        setConflict(newer);
        if (left.current) notSavedNotice('Somebody else saved different settings first.');
        return;
      }
      setBase(saved);
      setConflict(null);
      if (!welcomeKept(sent, saved.blueprint, from.blueprint)) {
        setRefused('Azaman did not keep your business welcome settings. They are still on this page and are not saved.');
        if (left.current) notSavedNotice('Azaman did not keep your business welcome settings.');
        return;
      }
      if (!layoutKept(sent, saved.blueprint)) {
        setRefused(LAYOUT_REFUSED);
        if (left.current) notSavedNotice('Azaman did not keep the storefront layout.');
        return;
      }
      if (!stylingKept(sent, saved.blueprint)) {
        setRefused(STYLING_REFUSED);
        if (left.current) notSavedNotice('Azaman did not keep your detail styling.');
        return;
      }
      if (!componentsKept(sent, saved.blueprint)) {
        setRefused(COMPONENTS_REFUSED);
        if (left.current) notSavedNotice('Azaman did not keep your storefront components.');
        return;
      }
      const latest = revision === edits.current;
      if (latest) setDraft(saved.blueprint);
      setMessage(latest ? SAVED : PARTLY_SAVED);
    },
    onError: (err, { blueprint }) => {
      unanswered.current = blueprint;
      if (left.current) notSavedNotice(err?.message || 'Azaman did not accept them.');
    },
    onSettled: () => { saving.current = false; },
  });

  const cornerWarning = cornerProblem(draft, (conflict || base)?.blueprint);
  const send = (from) => {
    if (cornerWarning) return;
    if (!validPlacement(draft.welcomePlacement) || (draft.welcome != null && !validWelcome(draft.welcome, draft.schemaVersion))) {
      setRefused('This version of the business welcome is unsupported. Reload Experience Studio before saving.');
      return;
    }
    saving.current = true;
    setMessage('');
    setRefused('');
    const blueprint = experienceToSend(draft, from.blueprint);
    if (from === conflict && blueprint.welcome && blueprint.welcomePlacement === undefined && from.blueprint.welcomePlacement === 'left') {
      blueprint.welcomePlacement = 'center';
    }
    saveMutation.mutate({ blueprint, from, revision: edits.current });
  };

  const patch = (path, value) => {
    edits.current += 1;
    setDraft((current) => {
      if (!current) return current;
      const next = structuredClone(current);
      let target = next;
      const parts = path.split('.');
      const leaf = parts.pop();
      for (const part of parts) target = target[part];
      target[leaf] = value;
      return next;
    });
    setMessage('');
  };

  const unsaved = Boolean(draft && base) && !same(draft, base.blueprint);

  // Closing the window asks first while changes are unsaved.
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  return {
    draft,
    patch,
    unsaved,
    conflict,
    message,
    saving: saveMutation.isPending,
    saveError: saveMutation.error?.message || refused,
    cornerWarning,
    save: () => { if (draft && base && !conflict && !saving.current) send(base); },
    /** Save what is on screen over the newer settings the merchant was shown. */
    keepMine: () => {
      if (!conflict || saving.current || cornerWarning) return;
      setBase(conflict);
      setConflict(null);
      send(conflict);
    },
    /** Drop the changes on screen for the newer settings. */
    takeNewer: () => {
      if (!conflict || saving.current) return;
      edits.current += 1;
      unanswered.current = null;
      setBase(conflict);
      setDraft(conflict.blueprint);
      setConflict(null);
      setMessage('');
      setRefused('');
      saveMutation.reset();
    },
  };
}

function notSavedNotice(reason) {
  toast.stop('Your last Experience settings were not saved', {
    description: `${reason} This was for the business you were working in when you pressed Save.`,
  });
}
