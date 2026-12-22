// ORD-060 (workflow test 20/12): what the order history says when the automatic send could not create the parcel.
import { renderStoredTextIn } from '@djaber/shared';
import { autoSendSkipReason } from './auto-send-skip';

describe('ORD-060 — reason of an automatic send that created no parcel', () => {
  it('office order without an office of the courier: the line says to choose the office, in the reader\'s language', () => {
    const reason = autoSendSkipReason({ code: 'VALIDATION_ERROR', fields: { stopdeskId: 'validation.required' } });
    expect(reason).toBe('§orders.history.reason.auto_send_skipped · §orders.history.reason.auto_send_stopdesk');
    expect(renderStoredTextIn(reason, 'fr')).toBe('envoi automatique au transporteur non fait · choisissez le bureau du transporteur (stop-desk), puis envoyez la commande');
    expect(renderStoredTextIn(reason, 'en')).toBe("automatic send to the courier not done · choose the courier's office (stop-desk), then send the order");
    expect(renderStoredTextIn(reason, 'ar')).toContain('لم يتم الإرسال التلقائي إلى شركة التوصيل · ');
  });

  it('incomplete address and no active courier: the cause is named', () => {
    expect(renderStoredTextIn(autoSendSkipReason({ code: 'ORDER_ADDRESS_REQUIRED' }), 'fr')).toBe('envoi automatique au transporteur non fait · adresse de livraison incomplète : complétez-la, puis envoyez la commande');
    const none = autoSendSkipReason({ code: 'DELIVERY_NO_COURIER', params: {} });
    expect(none).toBe('§orders.history.reason.auto_send_skipped · §error.DELIVERY_NO_COURIER');
    expect(renderStoredTextIn(none, 'fr')).toMatch(/^envoi automatique au transporteur non fait · Aucun transporteur actif/);
  });

  it('nothing to tell when the order moved on meanwhile or already has its parcel', () => {
    for (const code of ['DELIVERY_ORDER_ALREADY_SENT', 'DELIVERY_ORDER_NOT_CONFIRMED', 'DELIVERY_ORDER_DELIVERED', 'DELIVERY_ORDER_CANCELLED', 'DELIVERY_ORDER_RETURNED', 'ORDER_INVALID_TRANSITION', 'NOT_FOUND']) {
      expect(autoSendSkipReason({ code })).toBeNull();
    }
  });
});
