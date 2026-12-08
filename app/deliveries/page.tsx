import { Suspense } from 'react';
import Dashboard from '@/components/Dashboard';

// Direct link to the Delivery Map tab: https://sprint.birbals.com/deliveries
export default function DeliveriesPage() {
  return (
    <Suspense fallback={
      <div className="spinner-wrap" style={{ minHeight: '60vh' }}>
        <div className="spinner" />
        <div className="spinner-label">Loading…</div>
      </div>
    }>
      <Dashboard initialTab="map" />
    </Suspense>
  );
}
