// PV-DJABER-01 R8 retest (29/11 16:23): a recap already used by an order never confirms a second order.
import { hasDraft } from './order-confirmation';

const at = (min: number) => new Date(Date.now() - min * 60_000);
const recap = (min: number) => ({ name: 'create_order', at: at(min), result: { ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft: 'D1' } } });
const placed = (min: number) => ({ name: 'create_order', at: at(min), result: { ok: true, number: 'CMD-1036', draft: 'D1' } });

describe('hasDraft — a recap counts once', () => {
  it('recap shown, not yet ordered ⇒ it can be confirmed', () => {
    expect(hasDraft([recap(5)] as never, 'D1')).toBe(true);
  });
  it('recap shown then ordered ⇒ the same content needs a new recap', () => {
    expect(hasDraft([recap(20), placed(19)] as never, 'D1')).toBe(false);
  });
  it('a new recap after that order ⇒ it can be confirmed again', () => {
    expect(hasDraft([recap(20), placed(19), recap(2)] as never, 'D1')).toBe(true);
  });
});
