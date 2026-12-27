// Settings, the business profile: what is typed while a save is in flight is
// not wiped when the save finishes. Fields still as they were saved follow the
// saved profile (the server may tidy them); a field typed into meanwhile keeps
// what was typed.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const update = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal()), business: { update: (...a) => update(...a), me: vi.fn() } }));
const upload = vi.hoisted(() => vi.fn());
vi.mock('@/lib/apiCore', async (importOriginal) => ({ ...(await importOriginal()), request: (...a) => (String(a[0]).includes('/upload/') ? upload(...a) : Promise.reject(new Error('not asked here'))) }));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { ProfileTab } from '@/pages/Settings';

afterEach(() => { cleanup(); update.mockReset(); });

const OWNER = { id: 20 };
const START = { id: 'biz-1', userId: 20, businessName: 'Chef Abby', description: 'Old words', website: '', phoneNumber: '', country: 'GH', kybStatus: 'VERIFIED' };

/** The page, with an auth context whose profile is re-read as the server now holds it. */
function mount(serverHolds) {
  invalidatePermissionCache();
  function Harness() {
    const [bizProfile, setProfile] = useState(START);
    const refreshProfile = async () => {
      const business = { ...START, ...serverHolds() };
      setProfile(business);
      return { business };
    };
    return (
      <AuthContext.Provider value={{ user: OWNER, bizProfile, refreshProfile, isAdmin: false, isAdminView: false, isOwner: true }}>
        <ProfileTab />
      </AuthContext.Provider>
    );
  }
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><Harness /></QueryClientProvider>);
}

/** A save the test answers by hand. */
function heldSave() {
  let answer;
  update.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  return () => act(async () => { answer({ success: true }); });
}

const field = (label) => screen.getByLabelText(label);
const type = (label, value) => fireEvent.change(field(label), { target: { value } });

describe('saving the business profile', () => {
  it('takes a logo as a picture, says why a wrong file is not taken, and saves its address', async () => {
    const answer = heldSave();
    mount(() => ({ logoUrl: 'https://pictures.example/logo.webp' }));
    const input = screen.getByLabelText('Upload the logo');
    fireEvent.change(input, { target: { files: [new File(['x'], 'logo.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByText('Only JPEG, PNG, and WebP images are supported.')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
    upload.mockResolvedValue({ url: 'https://pictures.example/logo.webp' });
    const prototype = HTMLImageElement.prototype;
    const originals = [];
    function standIn(object, key, value) {
      const old = Object.getOwnPropertyDescriptor(object,key);
      originals.push(()=>old ? Object.defineProperty(object,key,old) : delete object[key]);
      Object.defineProperty(object,key,{configurable:true,value});
    }
    standIn(URL,'createObjectURL',()=> 'blob:photo');
    standIn(URL,'revokeObjectURL',vi.fn());
    standIn(prototype,'decode',async()=>{});
    standIn(prototype,'naturalWidth',600);
    standIn(prototype,'naturalHeight',400);
    standIn(HTMLDialogElement.prototype,'showModal',function(){ this.open=true; });
    standIn(HTMLCanvasElement.prototype,'getContext',()=>({translate(){},rotate(){},scale(){},drawImage(){}}));
    standIn(HTMLCanvasElement.prototype,'toBlob',(callback,type)=>callback(new Blob(['cropped'],{type})));
    try {
    fireEvent.change(input, { target: { files: [new File(['x'], 'logo.webp', { type: 'image/webp' })] } });
    fireEvent.click(await screen.findByText('Cancel'));
    expect(upload).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [new File(['x'], 'logo.webp', { type: 'image/webp' })] } });
    fireEvent.click(await screen.findByText('Rotate 90 degrees'));
    expect(upload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Use this crop'));
    expect(await screen.findByRole('button', { name: 'Change the logo' })).toBeTruthy();
    } finally { originals.forEach(restore=>restore()); }
    expect(upload.mock.calls[0][0]).toBe('/api/business/upload/image?folder=logos');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][0]).toMatchObject({ logoUrl: 'https://pictures.example/logo.webp' });
    await answer();
  });

  it('keeps what was typed while the save was in flight', async () => {
    const answer = heldSave();
    mount(() => ({ description: 'New words', website: 'https://chefabby.example/' }));
    type('Description', 'New words');
    type('Website', 'chefabby.example');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][0]).toMatchObject({ description: 'New words', website: 'chefabby.example' });
    // Typed after Save was pressed, before the server answered.
    type('Phone', '0244 000 000');
    await answer();
    await waitFor(() => expect(field('Website').value).toBe('https://chefabby.example/'));
    expect(field('Phone').value).toBe('0244 000 000');
    expect(field('Description').value).toBe('New words');
  });

  it('a field typed into again during the save keeps the newer words', async () => {
    const answer = heldSave();
    mount(() => ({ description: 'First draft' }));
    type('Description', 'First draft');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    type('Description', 'Second draft');
    await answer();
    await new Promise((r) => setTimeout(r, 20));
    expect(field('Description').value).toBe('Second draft');
  });

  it('with nothing typed during the save, the form follows the saved profile', async () => {
    const answer = heldSave();
    mount(() => ({ website: 'https://chefabby.example/' }));
    type('Website', 'chefabby.example');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await answer();
    await waitFor(() => expect(field('Website').value).toBe('https://chefabby.example/'));
  });
});
