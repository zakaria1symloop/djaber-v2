// 04 §12 pre-screen scoring and auto-approval (AT-MOD-03, unit).
import { DEFAULT_SENSITIVE_KEYWORDS, ModerationPrescreenService, foldText } from './moderation-prescreen.service';

const svc = new ModerationPrescreenService();
const rules = { brands: ['Louis Vuitton'], prohibited: ['arme'], words: ['arnaque'], sensitive: DEFAULT_SENSITIVE_KEYWORDS, priceRefs: [] };
const base = { workspaceId: 'w', name: 'Sac en cuir', description: 'Fait main', price: 4000, categoryId: null, categoryName: null, imageCount: 3, imageFlags: [] };

describe('moderation pre-screen', () => {
  it('a clean product with several photos scores 1, with one photo 0.95 (auto-approvable)', () => {
    expect(svc.score(base, rules, null)).toMatchObject({ aiScore: 1, aiFlags: [], sensitive: false });
    const one = svc.score({ ...base, imageCount: 1 }, rules, null);
    expect(one.aiScore).toBe(0.95);
    expect(one.aiFlags.map((f) => f.code)).toEqual(['single_image']);
  });

  it('flags protected brands, counterfeit wording, health claims, prohibited categories and blocked words (accent / case insensitive)', () => {
    const r = svc.score({ ...base, name: 'Sac LOUIS VUITTON copie qualité AAA', description: 'guérit le stress' }, rules, null);
    expect(r.aiFlags.map((f) => f.code).sort()).toEqual(['counterfeit_wording', 'health_claim', 'protected_brand']);
    expect(r.aiFlags.find((f) => f.code === 'protected_brand')?.field).toBe('name');
    expect(r.aiScore).toBe(0);
    expect(svc.score({ ...base, categoryName: 'Armes blanches' }, rules, null).aiFlags[0]).toMatchObject({ code: 'prohibited_category', field: 'categoryId' });
    expect(svc.score({ ...base, description: 'pas une ARNAQUE' }, rules, null).aiFlags[0]).toMatchObject({ code: 'blocked_word', field: 'description' });
  });

  it('journey J13r-4: counterfeit / health words match whole words — « تقليدية » (traditional), the « (copie) » of Dupliquer and « manucure » are no claim', () => {
    const codes = (p: Partial<typeof base> & Record<string, unknown>) => svc.score({ ...base, ...p }, rules, null).aiFlags.map((f) => f.code);
    expect(codes({ name: 'قندورة قسنطينية مطرزة', description: 'قندورة تقليدية مطرزة باليد' })).not.toContain('counterfeit_wording');
    expect(codes({ name: 'حلويات تقليدية علبة' })).not.toContain('counterfeit_wording');
    expect(codes({ name: 'لباس تقليدي', description: 'بالطريقة التقليدية' })).not.toContain('counterfeit_wording');
    expect(codes({ name: 'Robe kabyle brodée (copie)' })).not.toContain('counterfeit_wording');
    expect(codes({ name: 'Robe kabyle brodée (copy 2)' })).not.toContain('counterfeit_wording');
    expect(codes({ name: 'Photocopieuse A4' })).not.toContain('counterfeit_wording');
    expect(codes({ name: 'Kit manucure' })).not.toContain('health_claim');
    // the real claims still flag
    expect(codes({ name: 'ساعة تقليد ممتاز' })).toContain('counterfeit_wording');
    expect(codes({ name: 'Sac copie Louis Vuitton' })).toContain('counterfeit_wording');
    expect(codes({ description: 'Crème qui soigne l’acné' })).toContain('health_claim');
  });

  it('PV1: the keyword lists also scan variant names, search keywords and image captions (held for review)', () => {
    const variant = svc.score({ ...base, variantNames: ['Rouge', 'Modèle Arnaque'] }, rules, null);
    expect(variant.aiFlags[0]).toMatchObject({ code: 'blocked_word', message: 'arnaque', field: 'variants' });
    expect(ModerationPrescreenService.autoApprove(variant, 'trusted')).toBe(false);
    expect(svc.score({ ...base, keywords: ['sac', 'louis vuitton'] }, rules, null).aiFlags[0]).toMatchObject({ code: 'protected_brand', field: 'keywords' });
    expect(svc.score({ ...base, keywords: ['first copy'] }, rules, null).aiFlags[0]).toMatchObject({ code: 'counterfeit_wording', field: 'keywords' });
    expect(svc.score({ ...base, imageTexts: ['un sac Louis Vuitton marron', ''] }, rules, null).aiFlags[0]).toMatchObject({ code: 'protected_brand', field: 'images' });
    // the name still wins the attribution when the word is in both
    expect(svc.score({ ...base, name: 'Arnaque', keywords: ['arnaque'] }, rules, null).aiFlags[0]?.field).toBe('name');
    expect(svc.score({ ...base, variantNames: ['Noir'], keywords: ['cuir'], imageTexts: ['sac noir'] }, rules, null).aiFlags).toEqual([]);
  });

  it('misleading price vs the market reference (−87 %), logo in image, missing warranty for electronics', () => {
    const cheap = svc.score({ ...base, price: 500 }, rules, 4000);
    expect(cheap).toMatchObject({ marketReference: 4000 });
    expect(cheap.aiFlags[0]).toMatchObject({ code: 'misleading_price', field: 'price', message: '-87 %' });
    expect(svc.score({ ...base, imageFlags: ['logo'] }, rules, null).aiFlags[0]?.code).toBe('logo_in_image');
    const phone = svc.score({ ...base, categoryName: 'Téléphones & électronique', description: 'neuf' }, rules, null);
    expect(phone.sensitive).toBe(true);
    expect(phone.aiFlags.map((f) => f.code)).toContain('missing_warranty');
  });

  it('AT-MOD-03 auto-approval needs score ≥ 0.9, trust standard / trusted and a non-sensitive category', () => {
    expect(ModerationPrescreenService.autoApprove({ aiScore: 0.95, sensitive: false }, 'standard')).toBe(true);
    expect(ModerationPrescreenService.autoApprove({ aiScore: 0.95, sensitive: false }, 'trusted')).toBe(true);
    expect(ModerationPrescreenService.autoApprove({ aiScore: 0.95, sensitive: false }, 'new')).toBe(false);
    expect(ModerationPrescreenService.autoApprove({ aiScore: 0.99, sensitive: false }, 'watch')).toBe(false);
    expect(ModerationPrescreenService.autoApprove({ aiScore: 0.99, sensitive: true }, 'trusted')).toBe(false);
    expect(ModerationPrescreenService.autoApprove({ aiScore: 0.89, sensitive: false }, 'trusted')).toBe(false);
  });

  it('UX-034: a whole word of the platform lists is a banned hit (rejected at once); inside another word it only flags', () => {
    const variant = svc.score({ ...base, variantNames: ['Rouge', 'Modèle Arnaque'] }, rules, null);
    expect(variant.banned).toEqual({ code: 'blocked_word', word: 'arnaque', field: 'variants' });
    expect(ModerationPrescreenService.autoApprove(variant, 'trusted')).toBe(false);
    expect(svc.score({ ...base, description: 'pas une ARNAQUE !' }, rules, null).banned).toMatchObject({ field: 'description' });
    expect(svc.score({ ...base, categoryName: 'Arme' }, rules, null).banned).toEqual({ code: 'prohibited_category', word: 'arme', field: 'categoryId' });
    // a real compound (« arnaqueur », « armement ») contains the word but is another word: flagged for a moderator only
    const compound = svc.score({ ...base, name: 'Le guide de l’arnaqueur' }, rules, null);
    expect(compound.aiFlags[0]).toMatchObject({ code: 'blocked_word' });
    expect(compound.banned).toBeUndefined();
    expect(svc.score({ ...base, categoryName: 'Armement ancien' }, rules, null).banned).toBeUndefined();
    expect(svc.score(base, rules, null).banned).toBeUndefined();
    // Arabic words are matched whole too
    const ar = { ...rules, words: ['مخدرات'] };
    expect(svc.score({ ...base, description: 'بيع مخدرات هنا' }, ar, null).banned).toMatchObject({ word: 'مخدرات', field: 'description' });
  });

  it('recette 09/11 UX-043: French / English plural and feminine endings are rejected like the word (« armes », « drugs »)', () => {
    const fr = { ...rules, words: ['arme', 'drug', 'interdit'] };
    // journey J02-9: the hit names the form the text holds (the word to find and remove), not the listed one
    expect(svc.score({ ...base, name: 'Recette H-19 armes' }, fr, null).banned).toMatchObject({ code: 'blocked_word', word: 'armes', field: 'name' });
    expect(svc.score({ ...base, name: 'Recette H-19 drugs' }, fr, null).banned).toMatchObject({ word: 'drugs' });
    expect(svc.score({ ...base, name: 'Vente interdite' }, fr, null).banned).toMatchObject({ word: 'interdite' });
    expect(svc.score({ ...base, categoryName: 'Armes blanches' }, rules, null).banned).toEqual({ code: 'prohibited_category', word: 'armes', field: 'categoryId' });
    // « armée » is not « arme » + « e » (a word ending in e only takes s); compounds only flag
    expect(svc.score({ ...base, name: 'Surplus armée' }, fr, null).banned).toBeUndefined();
    expect(svc.score({ ...base, name: 'Drugstore kit' }, fr, null).banned).toBeUndefined();
    expect(svc.score({ ...base, name: 'Drugstore kit' }, fr, null).aiFlags[0]).toMatchObject({ code: 'blocked_word' });
  });

  it('retest 11/11 UX-053: a word listed in the plural rejects its singular too (« drogues » → « drogue », « drugs » → « drug »)', () => {
    const pl = { ...rules, words: ['drogues', 'drugs', 'couteaux', 'gas', 'kiss'] };
    expect(svc.score({ ...base, name: 'Recette UX-043 drogue' }, pl, null).banned).toMatchObject({ code: 'blocked_word', word: 'drogue', field: 'name' });
    expect(svc.score({ ...base, name: 'Recette UX-043 drogues' }, pl, null).banned).toMatchObject({ word: 'drogues' });
    expect(svc.score({ ...base, name: 'drug' }, pl, null).banned).toMatchObject({ word: 'drug' });
    expect(svc.score({ ...base, name: 'Couteau de chasse' }, pl, null).banned).toMatchObject({ word: 'couteau' });
    // a short word or a double s keeps its whole form; longer words still only flag
    expect(svc.score({ ...base, name: 'Ga 16' }, pl, null).banned).toBeUndefined();
    expect(svc.score({ ...base, name: 'Kis 16' }, pl, null).banned).toBeUndefined();
    expect(svc.score({ ...base, name: 'Droguerie du centre' }, pl, null).banned).toBeUndefined();
  });

  it('recette 09/11 (Badro): an agent name with an insult or a banned word is refused; ordinary words are not', async () => {
    const r = { ...rules, words: ['arnaque'], prohibited: ['arme'] };
    expect(await svc.bannedInName('Connard', r)).toBe('connard');
    expect(await svc.bannedInName('SuperConnard du 16', r)).toBe('connard');
    expect(await svc.bannedInName('Sara la pute', r)).toBe('pute');
    expect(await svc.bannedInName('زبي', r)).toBe('زبي');
    expect(await svc.bannedInName('9a7ba shop', r)).toBe('9a7ba');
    expect(await svc.bannedInName('Agent arnaques', r)).toBe('arnaque');
    expect(await svc.bannedInName('Vendeur d’armes', r)).toBe('arme');
    for (const ok of ['Sara', 'Agent technique', 'Salopette Store', 'Assistant unique', 'Amina — Boutique Dar El Kendil', 'Conseiller', null, '']) expect(await svc.bannedInName(ok, r)).toBeNull();
  });

  it('recette 11/11 (Badro): disguised spellings are read back — symbols / digits as letters, spaced letters, repeated letters, digits glued', async () => {
    const r = { ...rules, words: ['arnaque'], prohibited: ['arme'] };
    expect(await svc.bannedInName('C0nnard', r)).toBe('connard');
    expect(await svc.bannedInName('conn@rd', r)).toBe('connard');
    expect(await svc.bannedInName('$al0pe', r)).toBe('salope');
    expect(await svc.bannedInName('c.o.n.n.a.r.d', r)).toBe('connard');
    expect(await svc.bannedInName('Agent N I Q U E', r)).toBe('nique');
    expect(await svc.bannedInName('Connnnnard', r)).toBe('connard');
    expect(await svc.bannedInName('zebi16', r)).toBe('zebi');
    expect(await svc.bannedInName('Fuuuck shop', r)).toBe('fuck');
    expect(await svc.bannedInName('ZAMEL', r)).toBe('zamel');
    expect(await svc.bannedInName('الخنزير', r)).toBe('خنزير');
    expect(await svc.bannedInName('زبببي', r)).toBe('زبي');
    expect(await svc.bannedInName('Agent 4rn4que', r)).toBe('arnaque');
    // ordinary names, Algerian first names and darija numerals stay allowed
    for (const ok of ['Nazim', 'Assia', 'Hassiba', '3issa', 'Cocktail Bar', 'Unisex Store', 'Culture Shop', 'Sara 2026', 'Amine 16', 'Boutique Kelthoum', 'Agent technique', 'Salopette Store']) expect(await svc.bannedInName(ok, r)).toBeNull();
  });

  it('Houssem open point 15 (22/12): a listed word typed with spaces or separators between its letters is rejected on a product as on a name', () => {
    const r = { ...rules, words: ['drogue', 'arnaque', 'gas'], prohibited: ['arme'] };
    const hit = (p: Record<string, unknown>) => svc.score({ ...base, ...p }, r, null);
    // the three spellings of the tester, in each text a customer or the search reads
    expect(hit({ name: 'Pack d r o g u e 16' }).banned).toEqual({ code: 'blocked_word', word: 'drogue', field: 'name' });
    expect(hit({ description: 'Livraison rapide. d.r.o.g.u.e disponible' }).banned).toEqual({ code: 'blocked_word', word: 'drogue', field: 'description' });
    expect(hit({ description: 'Promo D-R-O-G-U-E-S !' }).banned).toMatchObject({ word: 'drogues', field: 'description' });
    expect(hit({ variantNames: ['Rouge', 'a_r_n_a_q_u_e'] }).banned).toMatchObject({ word: 'arnaque', field: 'variants' });
    expect(hit({ keywords: ['sac', 'g a s'] }).banned).toMatchObject({ word: 'gas', field: 'keywords' });
    // an apostrophe used as the separator hides nothing either
    expect(hit({ name: 'Sac d’r’o’g’u’e' }).banned).toMatchObject({ word: 'drogue', field: 'name' });
    expect(hit({ imageTexts: ['photo du produit', 'D R O G U E'] }).banned).toMatchObject({ word: 'drogue', field: 'images' });
    // a prohibited category keeps its own code, in a text or in the category name
    expect(hit({ name: 'Lot a r m e s anciennes' }).banned).toEqual({ code: 'prohibited_category', word: 'armes', field: 'name' });
    expect(hit({ categoryName: 'A.R.M.E' }).banned).toEqual({ code: 'prohibited_category', word: 'arme', field: 'categoryId' });
    // the moderator's row and the score carry the same cause as the refusal
    const spaced = hit({ name: 'Pack d r o g u e 16' });
    expect(spaced.aiFlags).toContainEqual({ code: 'blocked_word', message: 'drogue', field: 'name' });
    expect(spaced.aiScore).toBe(0.5);
    expect(ModerationPrescreenService.autoApprove(spaced, 'trusted')).toBe(false);
    // Arabic letters typed one by one
    expect(svc.score({ ...base, description: 'بيع م خ د ر ا ت هنا' }, { ...r, words: ['مخدرات'] }, null).banned).toMatchObject({ word: 'مخدرات', field: 'description' });
  });

  it('point 15, the guard: the one-letter words of a normal text never make a listed word, and a spaced word inside another is no hit', () => {
    const r = { ...rules, words: ['drogue', 'arnaque', 'gas', 'sale'], prohibited: ['arme'] };
    // short words nobody would list, listed here on purpose: the runs a normal sentence makes must not read as them (inside
    // another word they still flag for a moderator, as any listed word does — only the refusal is looked at)
    const absurd = { ...rules, words: ['ya', 'nya', 'ny', 'la', 'lat', 'sy', 'sa', 'sat', 'at', 'its', 'iam', 'xl', 'da', 'ko', 'hm', 'quil', 'dun'] };
    const notRefused = (description: string) => expect(svc.score({ ...base, description }, absurd, null).banned).toBeUndefined();
    const clean = (p: Record<string, unknown>) => {
      const res = svc.score({ ...base, ...p }, r, null);
      expect(res.banned).toBeUndefined();
      expect(res.aiFlags.map((f) => f.code)).not.toContain('blocked_word');
      expect(res.aiFlags.map((f) => f.code)).not.toContain('prohibited_category');
    };
    // French and English sentences made of one-letter words: elisions are one word, two letters in a row spell nothing
    notRefused('Il n’y a qu’à demander : il y a tout ce qu\'il faut, on l’a testé, on s’y fie. L’a-t-on dit ? Prix d’un seul.');
    notRefused("It's a T-shirt, that's a fact: men's S or M, I am sure.");
    notRefused('Taille X L, paiement en D.A, anti K.O, style H&M, col V à 2 boutons');
    // three letters typed one by one are a spelled word, whatever the word: the limit of the guard, stated
    expect(svc.score({ ...base, description: 'I a m here' }, absurd, null).banned).toMatchObject({ word: 'iam' });
    // sizes, abbreviations, dimensions, phone numbers typed digit by digit
    clean({ name: 'T-shirt col V', description: 'Tailles : S, M, L et X L. En P.V.C. Dimensions L x l x h. Tél. 0 5 5 0 1 2 3 4 5 6. Prix 1 5 0 0 DA.' });
    clean({ description: 'G. A. Sport — modèle A 4, série D R, lot de 3 x 2' });
    // each text is read on its own: the letters of two variants, two keywords or two captions never join
    clean({ variantNames: ['G', 'A', 'S'] });
    clean({ keywords: ['s', 'a', 'l', 'e'] });
    clean({ name: 'Robe taille G', description: 'A S de la mode' });
    clean({ imageTexts: ['vue de face g', 'a', 's'] });
    // the run must be the whole word: letters glued before or after it make another word (as « drugstore » typed plainly)
    clean({ name: 'x d r o g u e y' });
    clean({ description: 'd r o g u e r i e du centre' });
    // only letters typed one by one are joined: two-letter pieces stay apart
    clean({ description: 'dr og ue' });
    clean({ name: 'ar me' });
  });

  it('point 15: a name customers read is refused for an Arabic or darija word typed letter by letter too', async () => {
    const r = { ...rules, words: ['مخدرات'], prohibited: ['arme'] };
    expect(await svc.bannedInName('ز ب ي', r)).toBe('زبي');
    expect(await svc.bannedInName('متجر م.خ.د.ر.ا.ت', r)).toBe('مخدرات');
    expect(await svc.bannedInName('9 a 7 b a shop', r)).toBe('9a7ba');
    for (const ok of ['متجر د.ج', 'Boutique A B C', 'Sara S M L', 'ص ب 16']) expect(await svc.bannedInName(ok, r)).toBeNull();
  });

  it('folds Arabic diacritics and tatweel', () => {
    expect(foldText('تَقْلِيـــد')).toBe('تقليد');
    expect(svc.isSensitive('مستحضرات التجميل', rules)).toBe(true);
  });
  it('PV 09/11: an Arabic banned word is found with its article, particles and endings, whatever the hamza / ta marbuta spelling', () => {
    const ar = { ...rules, words: ['خمر', 'أسلحة', 'arnaque'] };
    expect(foldText('أسلحة')).toBe(foldText('اسلحه'));
    expect(svc.score({ ...base, name: 'بيع الخمر الأصلي' }, ar, null).banned).toMatchObject({ code: 'blocked_word', word: 'خمر', field: 'name' });
    expect(svc.score({ ...base, description: 'توصيل بالخمر لكل الولايات' }, ar, null).banned).toMatchObject({ word: 'خمر', field: 'description' });
    expect(svc.score({ ...base, name: 'اسلحه للبيع' }, ar, null).banned).toMatchObject({ word: 'أسلحة' });
    expect(svc.score({ ...base, name: 'والأسلحة' }, ar, null).banned).toMatchObject({ word: 'أسلحة' });
    // a longer word that merely contains it is not a hit
    expect(svc.score({ ...base, name: 'خمرية اللون' }, ar, null).banned).toBeUndefined();
    // French / English: the word with its plural ending too (recette 09/11 UX-043), not a longer word
    expect(svc.score({ ...base, name: 'Arnaques' }, ar, null).banned).toMatchObject({ word: 'arnaques' }) // J02-9: the form the text holds;
    expect(svc.score({ ...base, name: 'Arnaqueurs' }, ar, null).banned).toBeUndefined();
  });
});
