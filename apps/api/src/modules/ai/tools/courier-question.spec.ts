// PV-DJABER-03 D6 / D9 — the delivery-company question of the recap: asked once, never insisted on, and the answer read from the
// customer's own words.
import { withMsaWording } from '../msa';
import { courierAnswer, courierChoiceIn, courierNameOnly, courierQuestionAsked, courierQuestionOf, courierYesArgs, namedCompanies } from './courier-question';
import { latestRecap, recapYesArgs } from './order-confirmation';
import { courierNotedText, courierQuestionLine, orderRecapText, pendingRecap, serverRecapAsked } from './order-confirmation-text';

const yal = { id: 'acc-yal', name: 'Yalidine' };
const zr = { id: 'acc-zr', name: 'ZR Express' };
const dhd = { id: 'acc-dhd', name: 'DHD Livraison' };
const companies = [yal, zr];
const order = { clientName: 'Amine', clientPhone: '0555123456', secondPhone: null, wilayaId: 16, communeName: null, address: null, isStopdesk: true, stopdeskId: null, notes: null, items: [{ productId: 'p1', variantId: null, quantity: 1 }], replacesOrder: null };
const recap = (over: object = {}) => ({ items: [{ name: 'Robe satin', quantity: 1, unitPrice: 4500 }], deliveryFee: 300, total: 4800, clientName: 'Amine', clientPhone: '0555123456', secondPhone: null, wilaya: 'Alger', communeName: null, address: null, isStopdesk: true, replaces: null, ...over });
const asked = (at: Date, over: object = {}, draft = 'd1') => ({ name: 'create_order', at, result: { ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft, core: 'c1' }, recap: recap({ courierChoice: companies, ...over }), recapToShow: true, draftOrder: order } });
const placed = (at: Date) => ({ name: 'create_order', at, result: { ok: true, number: 'CMD-1', orderId: 'o1' } });
const plain = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe('the question — one line of the server recap, asked once', () => {
  it('stands right before the request to answer yes, in the customer’s language, naming the companies as the customer knows them', () => {
    for (const [lang, line] of [
      ['fr', '🚚 Société de livraison : Yalidine ou ZR Express ? Écrivez son nom si vous en préférez une, sinon nous choisissons pour vous.'],
      ['en', '🚚 Delivery company: Yalidine or ZR Express? Write its name if you prefer one, otherwise we choose for you.'],
      ['arabizi', '🚚 Société de livraison: Yalidine wela ZR Express? Ktb smitha ila t7ebb wahda, sinon nkhayrou 7na.'],
      ['ar', '🚚 شركة التوصيل: Yalidine أو ZR Express؟ اكتب اسمها إذا تحب وحدة منهم، وإلا نختارو حنا.'],
    ] as const) {
      const text = plain(orderRecapText(recap({ courierChoice: ['Yalidine', 'ZR Express'] }), lang));
      expect(text.split('\n').at(-2)).toBe(line);
      expect(serverRecapAsked(text)).toBe(true);
      expect(plain(courierQuestionLine(['Yalidine', 'ZR Express'], lang))).toBe(line);
    }
    expect(plain(courierQuestionLine(['Yalidine', 'ZR Express', 'DHD'], 'fr'))).toContain('Yalidine, ZR Express ou DHD ?');
    expect(withMsaWording(orderRecapText(recap({ courierChoice: ['Yalidine', 'ZR Express'] }), 'ar'))).toContain('اكتب اسمها إن كنت تفضّل إحداها، وإلا سنختار نحن.');
  });
  it('no line without a choice (one company, none, an order that is not delivered)', () => {
    expect(orderRecapText(recap(), 'fr')).not.toContain('🚚');
    expect(orderRecapText(recap({ courierChoice: ['Yalidine'] }), 'fr')).not.toContain('🚚');
    expect(orderRecapText(recap({ courierChoice: ['Yalidine', 'ZR Express'], noDelivery: true }), 'fr')).not.toContain('🚚');
  });
  it('the recap of the turn carries the companies’ names from the tool result', () => {
    expect(pendingRecap([asked(new Date())])?.courierChoice).toEqual(['Yalidine', 'ZR Express']);
    expect(courierQuestionOf(asked(new Date()).result)).toEqual(companies);
    expect(courierQuestionOf(asked(new Date(), { courierChoice: [yal] }).result)).toBeNull();
    expect(courierQuestionOf(placed(new Date()).result)).toBeNull();
  });
  it('asked once per order: the first recap that asked since the last order placed — never again, whatever was answered', () => {
    expect(courierQuestionAsked(undefined)).toBeNull();
    expect(courierQuestionAsked([{ name: 'create_order', at: minutesAgo(5), result: { ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft: 'd0', core: 'c0' }, recap: recap(), draftOrder: order } }])).toBeNull();
    const first = minutesAgo(10);
    // a later recap (the customer changed the order) does not ask again and the first question still stands
    const later = { name: 'create_order', at: minutesAgo(4), result: { ok: false, error: { code: 'CONFIRMATION_REQUIRED', draft: 'd2', core: 'c2' }, recap: recap(), recapToShow: true, draftOrder: order } };
    expect(courierQuestionAsked([asked(first), later])).toEqual({ at: first, companies });
    // once that order is placed, the next order of the conversation may be asked again
    expect(courierQuestionAsked([asked(first), placed(minutesAgo(8))])).toBeNull();
    const again = minutesAgo(2);
    expect(courierQuestionAsked([asked(first), placed(minutesAgo(8)), asked(again, {}, 'd3')])).toEqual({ at: again, companies });
  });
});

describe('the answer — one company named in the customer’s own words', () => {
  it.each([
    ['Yalidine', 'acc-yal'],
    ['yalidine svp', 'acc-yal'],
    ['je préfère Yalidine', 'acc-yal'],
    ['avec yalidin stp', 'acc-yal'],
    ['ZR Express', 'acc-zr'],
    ['zr', 'acc-zr'],
    ['ZR express merci', 'acc-zr'],
    ['zrexpress', 'acc-zr'],
    ['nheb yalidine', 'acc-yal'],
    ['ياليدين', 'acc-yal'],
    ['مع ياليدين من فضلك', 'acc-yal'],
    ['زد ار', 'acc-zr'],
  ])('« %s » names one company', (text, id) => {
    expect(courierChoiceIn([text], companies)?.id).toBe(id);
    expect(courierAnswer(text, companies)).toEqual({ company: companies.find((c) => c.id === id), yes: false });
  });
  it.each(['oui Yalidine', 'ok avec yalidine svp', 'ih yalidine', 'إيه ياليدين', 'yes ZR Express'])('« %s » is also the yes to the order', (text) => {
    expect(courierAnswer(text, companies)?.yes).toBe(true);
  });
  it.each([undefined, '', 'oui', 'ok merci', 'n’importe', 'comme vous voulez', 'peu importe', 'la moins chère', 'Maystro', 'ayi wahda', 'أي شركة', 'ما يهمش'])('« %s » names none: nothing is recorded, the shop chooses', (text) => {
    expect(courierChoiceIn(text ? [text] : [], companies)).toBeNull();
    expect(courierAnswer(text, companies)).toBeNull();
  });
  it.each(['pas Yalidine', 'sauf ZR Express', 'machi yalidine', 'ماشي ياليدين', 'Yalidine ou ZR Express', 'yalidine wela zr'])('« %s » is no choice of one company', (text) => {
    expect(courierChoiceIn([text], companies)).toBeNull();
    expect(courierAnswer(text, companies)).toBeNull();
  });
  it('a question or another request next to the name is not a bare answer (the model answers), but the name is still read at the order', () => {
    expect(courierAnswer('Yalidine livre en combien de jours ?', companies)).toBeNull();
    expect(courierAnswer('Yalidine et changez l’adresse à cité 5 juillet Bab Ezzouar', companies)).toBeNull();
    expect(courierAnswer('non, Yalidine', companies)).toBeNull();
    expect(courierChoiceIn(['Yalidine et changez l’adresse à cité 5 juillet Bab Ezzouar'], companies)?.id).toBe('acc-yal');
  });
  it('the last message that names a company decides; later messages that name none change nothing', () => {
    expect(courierChoiceIn(['Yalidine', 'finalement ZR Express', 'oui'], companies)?.id).toBe('acc-zr');
    expect(courierChoiceIn(['Yalidine', 'oui merci'], companies)?.id).toBe('acc-yal');
    expect(courierChoiceIn(['Yalidine', 'pas Yalidine finalement'], companies)).toBeNull();
  });
  it('a company whose name holds a yes word (« Top Livraison ») is no yes by its name — only a yes beside it is', () => {
    const top = [{ id: 'a1', name: 'Top Livraison' }, yal];
    expect(courierAnswer('Top Livraison', top)).toEqual({ company: top[0], yes: false });
    expect(courierAnswer('top livraison svp', top)?.yes).toBe(false);
    expect(courierAnswer('oui Top Livraison', top)?.yes).toBe(true);
    expect(courierAnswer('d’accord, Yalidine 👍', top)).toEqual({ company: yal, yes: true });
    const history = [asked(minutesAgo(2), { courierChoice: top })];
    expect(courierNameOnly(history, 'Top Livraison')).toBe(true);
    expect(courierNameOnly(history, 'ok Top Livraison')).toBe(false);
    expect(courierNameOnly(history, 'oui')).toBe(false);
    expect(courierNameOnly(undefined, 'Top Livraison')).toBe(false);
  });
  it('a company is told from another by its own words; a shared first word alone names neither', () => {
    const two = [{ id: 'a1', name: 'Express Sétif' }, { id: 'a2', name: 'Express Alger' }];
    expect(namedCompanies('express', two).companies).toEqual([]);
    expect(courierChoiceIn(['express alger'], two)?.id).toBe('a2');
    expect(courierChoiceIn(['dhd'], [yal, dhd])?.id).toBe('acc-dhd');
    expect(courierChoiceIn(['livraison'], [yal, dhd])).toBeNull();
    // an everyday first word alone names no company: « livraison rapide svp » is not « Rapide Colis »
    const rapide = [{ id: 'r1', name: 'Rapide Colis' }, yal];
    expect(courierChoiceIn(['livraison rapide svp'], rapide)).toBeNull();
    expect(courierChoiceIn(['top'], [{ id: 't1', name: 'Top Livraison' }, yal])).toBeNull();
    expect(courierChoiceIn(['rapide colis'], rapide)?.id).toBe('r1');
    expect(courierChoiceIn(['rapidecolis'], rapide)?.id).toBe('r1');
  });
});

describe('the server’s answers around the question', () => {
  it('a name alone is noted and the yes is asked again — the recap still waits', () => {
    const fr = courierNotedText('Yalidine', 'fr');
    expect(fr.split('\n')[0]).toBe('C’est noté : vous préférez Yalidine pour la livraison.');
    for (const lang of ['fr', 'ar', 'arabizi', 'en'] as const) expect(serverRecapAsked(courierNotedText('Yalidine', lang))).toBe(true);
    expect(withMsaWording(courierNotedText('Yalidine', 'ar'))).toContain('كشركة التوصيل التي تفضّلها.');
  });
  it('« oui Yalidine » is the yes to the recap that asked (the name is a word the recap showed); a plain « oui » stays a yes', () => {
    const history = [asked(minutesAgo(2))];
    expect(latestRecap(history)?.courierChoice).toEqual(companies);
    expect(recapYesArgs(history, 'oui', true)).toMatchObject({ items: [{ productId: 'p1', quantity: 1 }] });
    expect(courierYesArgs(history, 'oui avec Yalidine svp', true)).toMatchObject({ clientPhone: '0555123456', items: [{ productId: 'p1', quantity: 1 }] });
    expect(courierYesArgs(history, 'Yalidine', true)).toBeNull();
    expect(courierYesArgs(history, 'oui avec Yalidine', false)).toBeNull();
    expect(courierYesArgs([asked(minutesAgo(9)), placed(minutesAgo(8))], 'oui Yalidine', true)).toBeNull();
  });
});
