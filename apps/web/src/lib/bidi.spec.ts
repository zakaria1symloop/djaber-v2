// Journey 16/11 J03-7 / full-test 15/11 AI-CHAT-18: the left-to-right islands of a chat bubble (packages/ui `isolateNumbers`).
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isolateNumbers } from '../../../../packages/ui/src/bidi';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;
const html = (text: string) => renderToStaticMarkup(React.createElement(React.Fragment, null, isolateNumbers(text)));

describe('isolateNumbers', () => {
  it('an Arabic sentence: a bracketed Latin word stays one island with its brackets (J03-7)', () => {
    expect(html('التوصيل لنقطة الاستلام (stop-desk) لوهران بـ 400 دج')).toBe('التوصيل لنقطة الاستلام <bdi dir="ltr">(stop-desk)</bdi> لوهران بـ <bdi dir="ltr">400</bdi> دج');
    expect(html('نبعثوها مع ZR Express بـ 4 900 دج')).toBe('نبعثوها مع <bdi dir="ltr">ZR Express</bdi> بـ <bdi dir="ltr">4 900</bdi> دج');
  });
  it('a French sentence: only the number groups (AI-CHAT-18); no group ⇒ unchanged', () => {
    expect(html('La robe est à 4 900 DA (stop-desk)')).toBe('La robe est à <bdi dir="ltr">4 900</bdi> DA (stop-desk)');
    expect(html('Bonjour, la robe est disponible.')).toBe('Bonjour, la robe est disponible.');
    expect(html('شكرا على ثقتك')).toBe('شكرا على ثقتك');
  });
  // Super admin bug hunt 01/12 (« URLs, times and tracking numbers are flipped in Arabic »): a link, a time, a date, a phone or a
  // tracking number was cut into islands (« https » « :// » « djaber… », « 10 » « : » « 30 », « 16 » « - » « NDDY… ») that the
  // right-to-left bubble laid out in reverse — each is one island now
  it('an Arabic sentence: a link, a time, a date, a tracking number and a phone are one island each', () => {
    expect(html('تابع طلبك هنا: https://djaber.vercel.app/s/AbC-12?x=1.')).toBe('تابع طلبك هنا: <bdi dir="ltr">https://djaber.vercel.app/s/AbC-12?x=1</bdi>.');
    expect(html('رقم التتبع 16-NDDYMPUZHJ-ZR — https://djaber.vercel.app/s/abc (ZR Express).')).toBe('رقم التتبع <bdi dir="ltr" class="whitespace-nowrap">16-NDDYMPUZHJ-ZR</bdi> — <bdi dir="ltr">https://djaber.vercel.app/s/abc</bdi> <bdi dir="ltr">(ZR Express)</bdi>.');
    expect(html('نتصلو بيك على 10:30')).toBe('نتصلو بيك على <bdi dir="ltr">10:30</bdi>');
    expect(html('من 09:00 إلى 18:00')).toBe('من <bdi dir="ltr">09:00</bdi> إلى <bdi dir="ltr">18:00</bdi>');
    expect(html('يوم 2026-11-29 أو 29/11/2026')).toBe('يوم <bdi dir="ltr" class="whitespace-nowrap">2026-11-29</bdi> أو <bdi dir="ltr" class="whitespace-nowrap">29/11/2026</bdi>');
    expect(html('الهاتف +213 555 12 34 56 أو 0661-23-45-67')).toBe('الهاتف <bdi dir="ltr">+213 555 12 34 56</bdi> أو <bdi dir="ltr" class="whitespace-nowrap">0661-23-45-67</bdi>');
    expect(html('طلبك رقم #CMD-1042 وتخفيض -10%')).toBe('طلبك رقم <bdi dir="ltr" class="whitespace-nowrap">#CMD-1042</bdi> وتخفيض <bdi dir="ltr" class="whitespace-nowrap">-10%</bdi>');
  });
  it('the amounts, lists and Latin words of an Arabic recap keep their islands', () => {
    expect(html('ملخص الطلبية:\n- 2 × T-Shirt (red) : 1 500 دج')).toBe('ملخص الطلبية:\n- <bdi dir="ltr">2</bdi> × <bdi dir="ltr">T-Shirt</bdi> <bdi dir="ltr">(red)</bdi> : <bdi dir="ltr">1 500</bdi> دج');
    expect(html('المجموع: 14 000 دج، على 10:30')).toBe('المجموع: <bdi dir="ltr">14 000</bdi> دج، على <bdi dir="ltr">10:30</bdi>');
  });
  // UX-135 (03/12): a French confirmation naming a product in Arabic was laid out right to left (« .DA 30 000 : Total »)
  it('a French text with an Arabic product name stays a French text: only its number groups are islands', () => {
    expect(html('✅ Votre commande TEST-8329 est bien enregistrée\n- Website Development (تصميم وتطوير مواقع إلكترونية) × 1 : 30 000 DA\nTotal : 30 000 DA.')).toBe(
      '✅ Votre commande TEST-<bdi dir="ltr">8329</bdi> est bien enregistrée\n- Website Development (تصميم وتطوير مواقع إلكترونية) × <bdi dir="ltr">1</bdi> : <bdi dir="ltr">30 000</bdi> DA\nTotal : <bdi dir="ltr">30 000</bdi> DA.',
    );
    // an Arabic reply that starts with a Latin product name is still Arabic
    expect(html('Recette H-15 T-shirt متوفر بـ 2 000 دج، واش تحب المقاس؟')).toBe('<bdi dir="ltr">Recette H-15 T-shirt</bdi> متوفر بـ <bdi dir="ltr">2 000</bdi> دج، واش تحب المقاس؟');
  });
});
