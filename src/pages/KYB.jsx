/**
 * Verification (KYB): the documents that prove the business, and where they stand.
 *
 * The server (controllers/businessKybController.js) finds the business by the
 * caller's own ownership: GET /api/business/kyb/status answers
 * { kybStatus, documents: [{ documentType, status, documentUrl, reviewNotes }] }
 * for the owner and 403 for anyone else. POST .../submit answers
 * { documents, skipped, kybStatus }; an approved document is skipped, not replaced.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, FileCheck, Loader2, Upload } from 'lucide-react';
import { kyb as kybApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { KYB_STATUS_META } from '@/lib/utils';
import { Card, CardBody, PageHead, Tag, Button, Input, Failed, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { uploadImageToCloudinary, isCloudinaryConfigured, validateImageFile } from '@/lib/cloudinary';
import { Problem } from '@/components/growth/Problem';
import { plainError, PAGE_STYLE } from '@/lib/growthShared';

const DOC_TYPES = [
  { value: 'BUSINESS_REGISTRATION_CERT', label: 'Business registration certificate', desc: "The certificate from the Registrar General's Department" },
  { value: 'DIRECTOR_ID_FRONT', label: "Director's ID, front", desc: "Ghana Card, passport or driver's licence (front)" },
  { value: 'DIRECTOR_ID_BACK', label: "Director's ID, back", desc: 'The back of the same ID' },
  { value: 'TAX_IDENTIFICATION', label: 'Tax identification number (TIN)', desc: 'The GRA tax certificate or TIN document' },
  { value: 'PROOF_OF_ADDRESS', label: 'Proof of address', desc: 'A utility bill or bank statement from the last 3 months' },
  { value: 'SELFIE_WITH_ID', label: 'Selfie with ID', desc: 'A clear photo of the director holding their ID' },
];
const STATE_TONE = { UNVERIFIED: 'neutral', PENDING: 'hold', VERIFIED: 'go', REJECTED: 'stop' };
const DOC_TONE = { APPROVED: 'go', PENDING: 'hold', REJECTED: 'stop' };
const STATE_TEXT = {
  UNVERIFIED: 'Send your documents below to start verification.',
  PENDING: 'Your documents are being reviewed. This usually takes 24 to 48 hours.',
  VERIFIED: 'Your business is verified. You can take orders publicly.',
  REJECTED: 'Some documents were rejected. Read the reasons below and send them again.',
};

export default function KYB() {
  const { bizProfile, user, isAdminView } = useAuth() || {};
  const qc = useQueryClient();
  const owner = Boolean(bizProfile && user && bizProfile.userId === user.id) && !isAdminView;
  const [urls, setUrls] = useState({});
  const [expanded, setExpanded] = useState(null);
  const [uploading, setUploading] = useState(null);

  const q = useQuery({ queryKey: ['kyb-status'], queryFn: () => kybApi.status(), enabled: owner, retry: false });
  const submit = useMutation({
    mutationFn: (documents) => kybApi.submit(documents),
    onSuccess: (res) => {
      const sent = res.documents?.length || 0;
      const skipped = res.skipped?.length || 0;
      toast.go(`${sent} document${sent === 1 ? '' : 's'} sent for review${skipped ? `, ${skipped} already approved` : ''}`);
      qc.invalidateQueries({ queryKey: ['kyb-status'] });
      setUrls({});
    },
    onError: (e) => toast.stop(plainError(e, 'The documents could not be sent.')),
  });

  const upload = async (documentType, e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bad = validateImageFile(file);
    if (bad) return toast.stop(bad);
    setUploading(documentType);
    try { const url = await uploadImageToCloudinary(file, 'azaman-kyb'); setUrls((u) => ({ ...u, [documentType]: url })); toast.go('Uploaded. Send it for review when you are ready.'); }
    catch (err) { toast.stop(plainError(err, 'The upload failed.')); }
    finally { setUploading(null); }
  };

  const docs = q.data?.documents || [];
  const status = q.data?.kybStatus || 'UNVERIFIED';
  const docMap = Object.fromEntries(docs.map((d) => [d.documentType, d]));
  const toSend = Object.entries(urls).filter(([, u]) => u.trim()).map(([documentType, documentUrl]) => ({ documentType, documentUrl: documentUrl.trim() }));

  return (
    <div style={PAGE_STYLE}>
      <PageHead title="Verification" lede="Send your business documents to unlock public orders and posting on the marketplace." />

      {!owner ? (
        <Card><Failed testId="kyb-owner-only" title="Verification belongs to the business owner." body="The server shows it only to the owner, so it is not shown to staff or to an admin looking in." /></Card>
      ) : q.isLoading ? <Skel h={120} />
        : q.isError ? <Card><Problem error={q.error} what="your verification status" inline={false} onRetry={() => q.refetch()} testId="kyb-failed" /></Card>
          : (
            <>
              <Card>
                <CardBody>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <span style={{ width: 44, height: 44, borderRadius: 14, display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}><FileCheck size={22} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 2 }}>
                        <span style={{ fontWeight: 650, fontSize: 14.5 }}>Verification status</span>
                        <Tag tone={STATE_TONE[status] || 'neutral'}>{KYB_STATUS_META[status]?.label || status}</Tag>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-3)' }}>{STATE_TEXT[status]}</div>
                    </div>
                  </div>
                </CardBody>
              </Card>

              {status !== 'VERIFIED' && (
                <section className="i-section">
                  <div className="i-section__head"><div><h2 className="i-h2">Documents</h2><p className="i-section__lede">Upload an image, or paste the address of a file you have already uploaded</p></div></div>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {DOC_TYPES.map(({ value, label, desc }) => {
                      const existing = docMap[value];
                      const open = expanded === value;
                      return (
                        <Card key={value}>
                          <button type="button" onClick={() => setExpanded(open ? null : value)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', border: 0, background: 'none', textAlign: 'left', cursor: 'pointer', color: 'inherit' }}>
                            {existing ? <CheckCircle2 size={16} color={existing.status === 'REJECTED' ? 'var(--stop)' : existing.status === 'APPROVED' ? 'var(--go)' : 'var(--hold)'} /> : <span style={{ width: 16, height: 16, borderRadius: 99, border: '2px solid var(--line-firm)' }} />}
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span style={{ display: 'block', fontWeight: 620, fontSize: 13.5 }}>{label}</span>
                              <span style={{ display: 'block', fontSize: 12, color: 'var(--text-3)' }}>{desc}</span>
                            </span>
                            {existing && <Tag tone={DOC_TONE[existing.status] || 'neutral'}>{existing.status.toLowerCase()}</Tag>}
                            {open ? <ChevronUp size={16} color="var(--text-3)" /> : <ChevronDown size={16} color="var(--text-3)" />}
                          </button>
                          {open && (
                            <div style={{ padding: '0 14px 14px', display: 'grid', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                              {existing?.status === 'APPROVED' ? (
                                <div className="i-failed i-failed--inline" role="status"><CheckCircle2 size={15} style={{ flex: 'none' }} /><span>This document is approved and cannot be replaced.</span></div>
                              ) : (
                                <>
                                  {existing?.status === 'REJECTED' && existing.reviewNotes && (
                                    <div className="i-failed i-failed--inline" role="status" style={{ color: 'var(--stop)' }}><AlertCircle size={15} style={{ flex: 'none' }} /><span><strong>Why it was rejected:</strong> {existing.reviewNotes}</span></div>
                                  )}
                                  {isCloudinaryConfigured() && (
                                    <label className="i-btn i-btn--outline i-btn--sm" style={{ width: 'fit-content', cursor: uploading === value ? 'wait' : 'pointer' }}>
                                      {uploading === value ? <><Loader2 size={13} className="animate-spin" /> Uploading</> : <><Upload size={13} /> Upload an image</>}
                                      <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} disabled={uploading === value} onChange={(e) => upload(value, e)} />
                                    </label>
                                  )}
                                  <Input label="Document address" placeholder="https://res.cloudinary.com/..." value={urls[value] || ''} onChange={(e) => setUrls((u) => ({ ...u, [value]: e.target.value }))} />
                                  {existing?.status === 'REJECTED' && (urls[value] || '').trim() && (
                                    <div><Button size="sm" icon={Upload} busy={submit.isPending} onClick={() => submit.mutate([{ documentType: value, documentUrl: urls[value].trim() }])}>Send this document again</Button></div>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </Card>
                      );
                    })}
                  </div>
                  {toSend.length > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <Button variant="primary" icon={Upload} busy={submit.isPending} onClick={() => submit.mutate(toSend)}>Send {toSend.length} document{toSend.length === 1 ? '' : 's'} for review</Button>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
    </div>
  );
}
