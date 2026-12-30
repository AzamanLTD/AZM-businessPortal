import { afterEach, expect, it, vi } from 'vitest';
import { render, fireEvent, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PaymentReview from './PaymentReview';
import { request } from '@/lib/api';

vi.mock('@/lib/AuthContext', () => ({useAuth:()=>({bizProfile:{id:'shop'},user:{id:2}})}));
vi.mock('@/lib/api', () => ({request:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});

it('an outlet reviewer must check the external channel and cannot edit accounts', async () => {
  request.mockImplementation(async (url,options) => {
    if(url.endsWith('/proof')) return {file:{mime:'image/png',bytes:'abc'}};
    if(url.endsWith('/history')) return {history:[]};
    if(url.endsWith('/orders/1')) return {record:{id:'1',version:2,proof:{sender:'Ama',amount:'12.00'}}};
    if(options?.method==='POST') return {record:{version:3}};
    return {owner:false,orders:[{id:'1',amount:'12.00',orderRef:'A1',version:2}]};
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  fireEvent.click(await screen.findByText('Review receipt'));
  const checkbox=await screen.findByRole('checkbox');
  expect(screen.queryByText('Submit for approval')).toBeNull();
  expect(screen.queryByText('Grant receipt review only')).toBeNull();
  fireEvent.change(screen.getByLabelText('Actual GHS received'),{target:{value:'12.00'}});
  const button=screen.getByRole('button',{name:'Confirm receipt'});
  fireEvent.click(button);
  const posts=()=>request.mock.calls.filter(([,opts])=>opts?.method==='POST');
  expect(posts()).toHaveLength(0);
  fireEvent.click(checkbox);
  fireEvent.click(button);
  await waitFor(()=>expect(posts()).toHaveLength(1));
  expect(JSON.parse(posts()[0][1].body)).toEqual({type:'CONFIRM',version:2,checkedExternally:true,received:'12.00'});
});

it('the owner picks both a person and an outlet and sees the setup gate', async () => {
  request.mockResolvedValue({
    owner:true, account:null, outlets:[{id:'north',label:'North'}],
    employees:[{id:'worker',username:'Ama'}], grants:[],
    orders:[{id:'order',orderRef:'A2',amount:'20.00',version:1,outlet:'north'}],
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  expect(await screen.findByText(/Payment details are hidden until/)).toBeTruthy();
  expect(screen.queryByText('Awaiting payment evidence')).toBeNull();
  const button=screen.getByText('Grant receipt review only');
  fireEvent.click(button);
  const grants=()=>request.mock.calls.filter(([url])=>url.endsWith('/grant'));
  expect(grants()).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Outlet'),{target:{value:'north'}});
  fireEvent.change(screen.getByLabelText('Employee'),{target:{value:'worker'}});
  fireEvent.click(button);
  await waitFor(()=>expect(grants()).toHaveLength(1));
  expect(JSON.parse(grants()[0][1].body)).toEqual({employee:'worker',outlet:'north',grant:true});
});

it('closing the review removes evidence and reopening checks access again', async () => {
  request.mockResolvedValueOnce({owner:false,orders:[{id:'1',amount:'12.00',orderRef:'A1',version:2}]})
    .mockResolvedValueOnce({record:{id:'1',version:2,proof:{sender:'Ama',amount:'12.00'}}})
    .mockResolvedValueOnce({file:{mime:'image/png',bytes:'abc'}})
    .mockResolvedValueOnce({history:[]})
    .mockResolvedValueOnce({owner:false,orders:[]});
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  const toggle=screen.getByText('Shop payments and receipts');
  fireEvent.click(toggle);
  fireEvent.click(await screen.findByText('Review receipt'));
  expect(await screen.findByAltText('Customer payment evidence')).toBeTruthy();
  fireEvent.click(toggle);
  await waitFor(()=>expect(screen.queryByAltText('Customer payment evidence')).toBeNull());
  fireEvent.click(toggle);
  expect(await screen.findByText('No orders available to review.')).toBeTruthy();
  expect(screen.queryByText('Review receipt')).toBeNull();
});

it.each([['LESS','9.00'],['MORE','15.00']])('sends the actual amount for a %s dispute',async (reason,received)=>{
  request.mockImplementation(async (url,options)=>{
    if(url.endsWith('/proof')) return {file:{mime:'image/png',bytes:'abc'}};
    if(url.endsWith('/history')) return {history:[]};
    if(url.endsWith('/orders/1')) return {record:{id:'1',version:2,proof:{sender:'Ama',amount:'12.00'}}};
    if(options?.method==='POST') return {record:{version:3}};
    return {owner:false,orders:[{id:'1',amount:'12.00',orderRef:'A1',version:2}]};
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  fireEvent.click(await screen.findByText('Review receipt'));
  fireEvent.change(await screen.findByLabelText('Decision'),{target:{value:reason}});
  expect(screen.queryByRole('checkbox')).toBeNull();
  const submit=screen.getByText('Dispute payment');
  fireEvent.click(submit);
  const posts=()=>request.mock.calls.filter(([,options])=>options?.method==='POST');
  expect(posts()).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Actual GHS received'),{target:{value:received}});
  fireEvent.click(submit);
  await waitFor(()=>expect(posts()).toHaveLength(1));
  expect(JSON.parse(posts()[0][1].body)).toEqual({version:2,type:'DISPUTE',reason,received});
});

const quotePosts=()=>request.mock.calls.filter(([url,o])=>url.endsWith('/quote')&&o?.method==='POST');

it('the owner can send an optional one-time quote while direct accept stays for orders without one',async ()=>{
  request.mockResolvedValue({
    owner:true, account:{approved:true}, outlets:[{id:'north',label:'North'}],
    employees:[], grants:[],
    orders:[{id:'order',orderRef:'A3',amount:'50.00'}],
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  expect(await screen.findByText('Accept order and confirm total')).toBeTruthy();
  const send=screen.getByText('Send quote');
  fireEvent.click(send);
  expect(quotePosts()).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Discount outlet'),{target:{value:'north'}});
  fireEvent.change(screen.getByLabelText(/New total GHS/),{target:{value:'42.00'}});
  fireEvent.click(send);
  await waitFor(()=>expect(quotePosts()).toHaveLength(1));
  expect(JSON.parse(quotePosts()[0][1].body)).toEqual({outlet:'north',amount:'50.00',total:'42.00',version:0});
});

it('a sent quote hides direct accept and revising reuses the quote version',async ()=>{
  request.mockResolvedValue({
    owner:true, account:{approved:true}, outlets:[{id:'north',label:'North'}],
    employees:[], grants:[],
    orders:[{id:'order',orderRef:'A4',amount:'50.00',quote:{version:1,status:'SENT',original:'50.00',total:'42.00',discount:'8.00',outlet:'north',expiresAt:'2026-12-22T00:00:00Z'}}],
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  expect(await screen.findByText(/Quote sent/)).toBeTruthy();
  expect(screen.queryByText('Accept order and confirm total')).toBeNull();
  const revise=screen.getByText('Revise quote');
  fireEvent.change(screen.getByLabelText(/New total GHS/),{target:{value:'40.00'}});
  fireEvent.click(revise);
  await waitFor(()=>expect(quotePosts()).toHaveLength(1));
  expect(JSON.parse(quotePosts()[0][1].body)).toEqual({outlet:'north',amount:'50.00',total:'40.00',version:1});
});

it('a declined quote can be replaced through the same endpoint',async ()=>{
  request.mockResolvedValue({
    owner:true, account:{approved:true}, outlets:[{id:'north',label:'North'}],
    employees:[], grants:[],
    orders:[{id:'order',orderRef:'A5',amount:'50.00',quote:{version:2,status:'DECLINED',original:'50.00',total:'42.00',outlet:'north'}}],
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  expect(await screen.findByText(/Quote declined/)).toBeTruthy();
  expect(screen.queryByText('Accept order and confirm total')).toBeNull();
  const replace=screen.getByText('Replace quote');
  fireEvent.change(screen.getByLabelText(/New total GHS/),{target:{value:'38.00'}});
  fireEvent.click(replace);
  await waitFor(()=>expect(quotePosts()).toHaveLength(1));
  expect(JSON.parse(quotePosts()[0][1].body)).toEqual({outlet:'north',amount:'50.00',total:'38.00',version:2});
});

it.each(['SENT', 'DECLINED', 'EXPIRED'])('keeps a %s quote separate from the current amount', async status => {
  request.mockResolvedValue({
    owner:true, outlets:[], employees:[], grants:[],
    orders:[{id:'order', orderRef:'A7', amount:'50.00',
      quote:{version:1, status, original:'50.00', total:'42.00', discount:'8.00'}}],
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  expect(await screen.findByText('A7 · GHS 50.00')).toBeTruthy();
  expect(screen.getByText(/Proposed GHS 42\.00 · Proposed saving GHS 8\.00/)).toBeTruthy();
  expect(screen.queryByText(/now GHS|saves GHS|Saved GHS/i)).toBeNull();
});

it('shows the accepted saving on the receipt without reducing the server amount twice', async () => {
  request.mockResolvedValue({
    owner:true, outlets:[], employees:[], grants:[],
    orders:[{id:'order', orderRef:'A8', amount:'42.00', version:2,
      quote:{version:1, status:'ACCEPTED', original:'50.00', total:'42.00', discount:'8.00'}}],
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  expect(await screen.findByText('A8 · GHS 42.00')).toBeTruthy();
  expect(screen.getByText(/Quote accepted · Was GHS 50\.00 · Saved GHS 8\.00/)).toBeTruthy();
  expect(screen.queryByText(/34\.00|Proposed/)).toBeNull();
  expect(screen.getByText('Review receipt')).toBeTruthy();
});

it('does not describe an accepted saving when the receipt still has a different amount', async () => {
  request.mockResolvedValue({
    owner:true, outlets:[], employees:[], grants:[],
    orders:[{id:'order', orderRef:'A9', amount:'50.00', version:1,
      quote:{version:1, status:'ACCEPTED', original:'50.00', total:'42.00', discount:'8.00'}}],
  });
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  expect(await screen.findByText(/quote and order amounts could not be verified/)).toBeTruthy();
  expect(screen.queryByText(/Saved GHS/)).toBeNull();
});

it('revokes only the grant shown on the selected outlet',async ()=>{
  const data = {owner:true,orders:[],outlets:[{id:'north',label:'North'},{id:'south',label:'South'}],
    employees:[{id:'staff',username:'Ama'}], grants:[{employee:'staff',outlet:'south'}]};
  request.mockResolvedValueOnce(data).mockResolvedValueOnce({success:true}).mockResolvedValueOnce({...data,grants:[]});
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  fireEvent.click(await screen.findByText('Revoke'));
  await waitFor(()=>expect(screen.queryByText('Revoke')).toBeNull());
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({employee:'staff',outlet:'south',grant:false});
});

it('previews the exact saving and refuses an invalid discount before submission',async()=>{
  request.mockResolvedValue({owner:true,account:{approved:true},outlets:[{id:'north',label:'North'}],employees:[],grants:[],
    orders:[{id:'order',orderRef:'A6',amount:'50.00'}]});
  render(<MemoryRouter><PaymentReview/></MemoryRouter>);
  fireEvent.click(screen.getByText('Shop payments and receipts'));
  const input=await screen.findByLabelText(/New total GHS/);
  fireEvent.change(screen.getByLabelText('Discount outlet'),{target:{value:'north'}});
  for (const value of ['50','50.10','0','49.999','-10','2e1']) {
    fireEvent.change(input,{target:{value}});
    expect(screen.getByText('Send quote').disabled).toBe(true);
  }
  fireEvent.change(input,{target:{value:'49.99'}});
  expect(screen.getByText('Buyer saves GHS 0.01')).toBeTruthy();
  expect(screen.getByText('Send quote').disabled).toBe(false);
  expect(quotePosts()).toHaveLength(0);
});
