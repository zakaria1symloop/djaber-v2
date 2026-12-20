import { zrText } from './zrexpress-app.adapter';

describe('zrText (client row 108: ZR refuses some characters in a product name)', () => {
  it('the refused summary of CMD-1009 keeps its words without : | /', () => {
    const t = zrText('Smartphone X (Variante B : Capacité: 256 Go | Couleur: Noir) ×2, Veste de Pluie Imperméable Noir ×1');
    expect(t).toBe('Smartphone X (Variante B Capacité 256 Go Couleur Noir) ×2, Veste de Pluie Imperméable Noir ×1');
    expect(zrText('Robe S/M')).toBe('Robe S M');
  });
  it('Arabic names and plain names are unchanged', () => {
    expect(zrText('دلائل الخيرات وشوارق الأنوار ×1')).toBe('دلائل الخيرات وشوارق الأنوار ×1');
    expect(zrText("T-Shirt d'été (black2) ×2")).toBe("T-Shirt d'été (black2) ×2");
  });
});
