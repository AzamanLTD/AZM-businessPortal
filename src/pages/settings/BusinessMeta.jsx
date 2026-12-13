// src/pages/settings/BusinessMeta.jsx
// Settings, Profile tab: the details that belong to the kind of business
// (a hotel's check-in times, a restaurant's cuisine...). They live in
// businessMeta. The server's profile update does not take businessMeta (it
// keeps only the fields in services/businessService.js UPDATABLE_FIELDS, and
// says success), so the page shows what is stored and says editing is not
// available yet, instead of offering fields that would not be saved.
import { Fragment } from 'react';
import { Building, Utensils, Bus, ShoppingBag } from '@/components/icons';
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon size={16} strokeWidth={1.75} color="var(--text-3)" /><h2 className="i-h3">{config.label}</h2></div>
      </CardHead>
      <CardBody>
        {stored.length > 0 && (
          <dl className="i-kv" style={{ marginBottom: 16 }}>
            {stored.map(([key, label]) => (
              <Fragment key={key}>
                <dt>{label}</dt>
                <dd>{show(meta[key])}</dd>
              </Fragment>
            ))}
          </dl>
        )}
        <p className="i-small" style={{ margin: 0 }}>
          {stored.length === 0 ? 'No details are stored for this business. ' : ''}Editing these details is not available yet.
        </p>
      </CardBody>
    </Card>
  );
}
