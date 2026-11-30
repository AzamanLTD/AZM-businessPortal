// src/pages/settings/BusinessMeta.jsx
// Settings, Profile tab: the details that belong to the kind of business
// (a hotel's check-in times, a restaurant's cuisine...). They live in
// businessMeta. The server's profile update does not take businessMeta (it
// keeps only the fields in services/businessService.js UPDATABLE_FIELDS, and
// says success), so the page shows what is stored and says editing is not
// available yet, instead of offering fields that would not be saved.
import { Building, Utensils, Bus, ShoppingBag } from 'lucide-react';
import { Card, CardHead, CardBody } from '@/components/instrument';

const HOTEL = {
  icon: Building,
  label: 'Hotel and stay details',
  fields: [
    ['starRating', 'Star rating'], ['checkInTime', 'Check-in time'], ['checkOutTime', 'Check-out time'], ['totalRooms', 'Total rooms'],
    ['amenities', 'Amenities'], ['petPolicy', 'Pet-friendly'],
  ],
};
const CATEGORY_FIELDS = {
  REAL_ESTATE: HOTEL,
  HOSPITALITY: HOTEL,
  FOOD_BEVERAGE: {
    icon: Utensils,
    label: 'Restaurant details',
    fields: [
      ['cuisine', 'Cuisine'], ['priceRange', 'Price range'], ['dressCode', 'Dress code'], ['reservationPolicy', 'Reservation policy'],
      ['seatingCapacity', 'Seating capacity'], ['servesAlcohol', 'Serves alcohol'], ['vegetarianOptions', 'Vegetarian options'],
    ],
  },
  LOGISTICS: {
    icon: Bus,
    label: 'Transit and transport details',
    fields: [
      ['serviceArea', 'Service area'], ['vehicleTypes', 'Vehicle types'], ['bookingLeadTime', 'Booking lead time (hours)'],
      ['maxPassengers', 'Passengers per vehicle'], ['allowsPets', 'Allows pets'], ['airportPickup', 'Airport pickup'],
    ],
  },
  RETAIL: {
    icon: ShoppingBag,
    label: 'Retail details',
    fields: [['returnPolicy', 'Return policy'], ['deliveryAvailable', 'Delivery'], ['pickupAvailable', 'In-store pickup'], ['minOrderAmount', 'Minimum order (GHS)']],
  },
};

const show = (v) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));

export default function BusinessMeta({ meta, category }) {
  const config = CATEGORY_FIELDS[category];
  if (!config) return null;
  const Icon = config.icon;
  const stored = config.fields.filter(([key]) => meta?.[key] !== undefined && meta?.[key] !== null && meta?.[key] !== '');
  return (
    <Card data-testid="business-meta">
      <CardHead>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon size={15} color="var(--accent-ink)" /><h2 className="i-h2">{config.label}</h2></div>
      </CardHead>
      <CardBody>
        {stored.length > 0 && (
          <dl style={{ margin: '0 0 10px', display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            {stored.map(([key, label]) => (
              <div key={key}>
                <dt style={{ fontSize: 12, color: 'var(--text-3)' }}>{label}</dt>
                <dd style={{ margin: 0, fontWeight: 600, fontSize: 13 }}>{show(meta[key])}</dd>
              </div>
            ))}
          </dl>
        )}
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>
          {stored.length === 0 ? 'No details are stored for this business. ' : ''}Editing these details is not available yet.
        </p>
      </CardBody>
    </Card>
  );
}
