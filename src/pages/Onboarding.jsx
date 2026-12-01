import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { business as businessApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { Button, Card, CardBody, Input, Textarea, Select } from '@/components/instrument';
import { Store, AlertCircle } from 'lucide-react';
import { toast } from '@/lib/toast';

const CATEGORIES = [
  { value: '',                   label: 'Select your business type' },
  // ── Primary: Transit, Restaurants, Hotels ──────────────────────────────
  { value: 'LOGISTICS',          label: 'Transit and transport' },
  { value: 'FOOD_BEVERAGE',      label: 'Restaurants' },
  { value: 'REAL_ESTATE',        label: 'Hotels and stays' },
  // ── Secondary ───────────────────────────────────────────────────────────
  { value: 'RETAIL',             label: 'Retail' },
  { value: 'HEALTH_WELLNESS',    label: 'Health and wellness' },
  { value: 'EDUCATION',          label: 'Education' },
  { value: 'ENTERTAINMENT',      label: 'Entertainment' },
  { value: 'FREELANCE_SERVICES', label: 'Services' },
  { value: 'TECHNOLOGY',         label: 'Technology' },
  { value: 'FINANCIAL_SERVICES', label: 'Financial services' },
  { value: 'OTHER',              label: 'Other' },
];

const TITLE = { margin: 0, font: '600 20px/1.3 var(--font)', letterSpacing: '-0.012em', color: 'var(--text)' };

export default function Onboarding() {
  const { refreshProfile } = useAuth();

  const [step, setStep] = useState(1);
  const [form, setForm] = useState({
    businessName: '',
    category: '',
    description: '',
    website: '',
    phoneNumber: '',
    contactEmail: '',
    address: '',
    country: 'GH',
  });
  const [error, setError] = useState('');

  const createMutation = useMutation({
    mutationFn: (data) => businessApi.register(data),
    onSuccess: () => {
      toast.go('Business profile created!');
      refreshProfile();
    },
    onError: (e) => setError(e.message),
  });

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const nextStep = () => {
    setError('');
    if (step === 1) {
      if (!form.businessName.trim()) return setError('Business name is required.');
      if (!form.category)            return setError('Please select a category.');
    }
    setStep(s => s + 1);
  };

  const handleSubmit = () => {
    setError('');
    if (!form.businessName.trim()) return setError('Business name is required.');
    createMutation.mutate(form);
  };

  return (
    <div className="min-h-screen flex items-center justify-center" style={{ padding: 24, background: 'var(--bg)' }}>
      <div className="w-full" style={{ maxWidth: 460 }}>

        {/* Logo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 28 }}>
          <span style={{ width: 40, height: 40, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
            <Store size={20} strokeWidth={1.75} />
          </span>
          <div>
            <p style={{ margin: 0, font: '600 15px/1.3 var(--font)', color: 'var(--text)' }}>Azaman</p>
            <p className="i-small" style={{ margin: 0 }}>Business portal</p>
          </div>
        </div>

        {/* Step indicator */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20 }}>
          {[1, 2].map(s => (
            <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div
                className="i-num"
                style={{
                  width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', font: '600 13px/1 var(--font)',
                  transition: 'background-color var(--t-hover) var(--ease), border-color var(--t-hover) var(--ease), color var(--t-hover) var(--ease)',
                  ...(s <= step
                    ? { background: 'var(--accent-soft)', border: '1.5px solid var(--accent-ink)', color: 'var(--accent-ink)' }
                    : { background: 'transparent', border: '1.5px solid var(--line-firm)', color: 'var(--text-3)' }),
                }}
              >
                {s}
              </div>
              {s < 2 && <div style={{ width: 48, height: 2, borderRadius: 'var(--rp)', background: step > s ? 'var(--accent)' : 'var(--line)' }} />}
            </div>
          ))}
          <span className="i-small" style={{ marginLeft: 8 }}>Step {step} of 2</span>
        </div>

        <Card>
          <CardBody>
            {/* Step 1 — Core info */}
            {step === 1 && (
              <div style={{ display: 'grid', gap: 16 }}>
                <div>
                  <h2 style={TITLE}>Set up your business</h2>
                  <p className="i-muted" style={{ margin: '4px 0 0' }}>Tell us the basics about your business.</p>
                </div>
                <Input
                  label="Business name"
                  placeholder="e.g. Kofi Designs, Ama's Kitchen..."
                  value={form.businessName}
                  onChange={set('businessName')}
                  autoFocus
                />
                <Select
                  label="Business category"
                  value={form.category}
                  onChange={set('category')}
                  options={CATEGORIES}
                />
                <Textarea
                  label="Description (optional)"
                  placeholder="What does your business offer? Who are your customers?"
                  value={form.description}
                  onChange={set('description')}
                  rows={3}
                />
              </div>
            )}

            {/* Step 2 — Contact info */}
            {step === 2 && (
              <div style={{ display: 'grid', gap: 16 }}>
                <div>
                  <h2 style={TITLE}>Contact information</h2>
                  <p className="i-muted" style={{ margin: '4px 0 0' }}>Help customers reach you. All fields are optional.</p>
                </div>
                <Input label="Phone number"  placeholder="+233 20 000 0000"    value={form.phoneNumber}   onChange={set('phoneNumber')} />
                <Input label="Contact email" placeholder="contact@yourbiz.com" value={form.contactEmail}  onChange={set('contactEmail')} type="email" />
                <Input label="Website"       placeholder="https://yourbiz.com"  value={form.website}       onChange={set('website')} />
                <Input label="Address"       placeholder="Business address"      value={form.address}       onChange={set('address')} />
              </div>
            )}

            {/* Error */}
            {error && (
              <div className="i-banner i-banner--stop" style={{ marginTop: 16 }}>
                <AlertCircle size={16} strokeWidth={1.75} />
                <div className="i-banner__body">{error}</div>
              </div>
            )}

            {/* Actions */}
            <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
              {step > 1 && (
                <Button onClick={() => setStep(s => s - 1)} style={{ flex: 1 }}>
                  Back
                </Button>
              )}
              {step < 2 ? (
                <Button variant="primary" onClick={nextStep} style={{ flex: 1 }}>
                  Continue
                </Button>
              ) : (
                <Button variant="primary" onClick={handleSubmit} busy={createMutation.isPending} style={{ flex: 1 }}>
                  Create my business
                </Button>
              )}
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
