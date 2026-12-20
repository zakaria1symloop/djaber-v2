import { maskPersonal } from './personal';

const p = { names: ['Mehdi Hadj', 'QA R1'], streets: ['cité 500 logements bâtiment 2'] };

describe('customer name and street inside messages (UX-117)', () => {
  it('order recap (fr / en / ar): phone, name and street hidden; commune and wilaya stay', () => {
    expect(maskPersonal('Voici le récapitulatif :\n- 1 × Robe : 2 500 DA\nNom : Mehdi Hadj\nTéléphone : 0661987654\nAdresse : rue des Oliviers 4, Bab Ezzouar, Alger\nConfirmez-vous ?')).toBe(
      'Voici le récapitulatif :\n- 1 × Robe : 2 500 DA\nNom : Mehdi H.\nTéléphone : 06•• •• •• 54\nAdresse : ••••, Bab Ezzouar, Alger\nConfirmez-vous ?',
    );
    expect(maskPersonal('Name: Amina Benali\nAddress: 12 Main street, Oran')).toBe('Name: Amina B.\nAddress: ••••, Oran');
    expect(maskPersonal('الاسم: أمينة بن علي\nالعنوان: حي النور رقم 4، باب الزوار، الجزائر')).toBe('الاسم: أمينة ع.\nالعنوان: ••••، باب الزوار، الجزائر');
  });
  it('stored name and street anywhere in a text, whatever the case and spacing; not inside another word', () => {
    expect(maskPersonal('Merci MEHDI  hadj, livraison à Cité 500 logements Bâtiment 2, Bab Ezzouar', p)).toBe('Merci Mehdi H., livraison à ••••, Bab Ezzouar');
    expect(maskPersonal('QA R1 et QA R12', p)).toBe('QA R. et QA R12');
  });
  it('a text with nothing personal, an empty text', () => {
    expect(maskPersonal('Le prix est 2 500 DA', p)).toBe('Le prix est 2 500 DA');
    expect(maskPersonal(null, p)).toBeNull();
  });
});
