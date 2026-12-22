// MOD-06 bulk / row « Rejeter » (04 §12 Decisions, 11 MODERATION_REASON_REQUIRED, 13 AT-MOD-04): a refusal without its reason
// or its message says « Motif et message au marchand obligatoires. » — the dialog read « Vérifiez les champs. » (run of 22/12).
import { bulkRejectRefusal } from './moderation.service';

describe('bulkRejectRefusal', () => {
  const full = { decision: 'misleading', reasonTemplateKey: 'misleading', merchantMessage: 'Les dimensions annoncées sont fausses.' };
  it('a reason, its template and a message: the refusal may go on', () => expect(bulkRejectRefusal(full)).toBeNull());
  it('nothing chosen: MODERATION_REASON_REQUIRED, every missing field named', () => {
    expect(bulkRejectRefusal({})).toEqual({ code: 'MODERATION_REASON_REQUIRED', fields: { decision: 'validation.required', reasonTemplateKey: 'validation.required', merchantMessage: 'validation.required' } });
  });
  it('a message without a reason, or a reason without a message (spaces are no message): MODERATION_REASON_REQUIRED', () => {
    expect(bulkRejectRefusal({ merchantMessage: 'Ajoutez' })?.code).toBe('MODERATION_REASON_REQUIRED');
    expect(bulkRejectRefusal({ ...full, merchantMessage: '   ' })).toEqual({ code: 'MODERATION_REASON_REQUIRED', fields: { merchantMessage: 'validation.required' } });
    expect(bulkRejectRefusal({ ...full, decision: null })).toEqual({ code: 'MODERATION_REASON_REQUIRED', fields: { decision: 'validation.required' } });
  });
  it('only the template key missing (a field no user types): a plain validation error', () => {
    expect(bulkRejectRefusal({ ...full, reasonTemplateKey: undefined })).toEqual({ code: 'VALIDATION_ERROR', fields: { reasonTemplateKey: 'validation.required' } });
  });
});
