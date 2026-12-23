// The delivery companies Djaber sends parcels to (DLV-03), with their official logo in one colour: the logo is a mask, the text
// colour paints it. Decoration: whoever shows it also writes the name.
import { cn } from '@djaber/ui';
import ecotrack from './photos/courier-ecotrack.webp';
import yalidine from './photos/courier-yalidine.webp';
import zrexpress from './photos/courier-zrexpress.webp';

export const COURIERS = [
  { id: 'zrexpress', name: 'ZR Express', logo: zrexpress },
  { id: 'yalidine', name: 'Yalidine', logo: yalidine },
  { id: 'ecotrack', name: 'EcoTrack', logo: ecotrack },
] as const;
export type Courier = (typeof COURIERS)[number];

export function CourierLogo({ courier, className }: { courier: Courier; className?: string }) {
  const mask = `url(${courier.logo.src}) center / contain no-repeat`;
  return <span aria-hidden className={cn('block bg-current', className)} style={{ mask, WebkitMask: mask }} data-logo={courier.id} />;
}
