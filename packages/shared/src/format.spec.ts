// Formula-injection guard shared by every file Djaber writes (06 §7): exports, error reports, example files.
import { describe, expect, it } from 'vitest';
import { startsSpreadsheetFormula } from './format';

describe('startsSpreadsheetFormula (PGR-006 / client row 104, 21/12)', () => {
  it('« = », « + », « - », tab and carriage return always start a formula', () => {
    for (const text of ['=SUM(A1)', '=1+1', '+213555123456', '-5', '-A1', '\t=1', '\r=1']) expect([text, startsSpreadsheetFormula(text)]).toEqual([text, true]);
  });
  it('a plain account name behind « @ » is text (letters of any script, digits, « _ », « . »)', () => {
    for (const text of ['@boutique.demo.7609', '@lalla_shop', '@a', '@Boutique2026', '@متجر', '@SUM', '@dz.2026', '@abcd12']) expect([text, startsSpreadsheetFormula(text)]).toEqual([text, false]);
  });
  it('« @ » before what a formula needs is one: a call, an operator, a space, a quote, « | », « ! », nothing', () => {
    for (const text of ['@SUM(1+1)', "@SUM(1+1)*cmd|' /C calc'!A0", '@cmd|x!A0', '@A1+B1', '@ boutique', '@boutique demo', '@"x"', '@=1', '@', '@@SUM(1)']) expect([text, startsSpreadsheetFormula(text)]).toEqual([text, true]);
  });
  it('« @ » before what a spreadsheet could read as a value is one too: a cell address, a number, TRUE / FALSE', () => {
    for (const text of ['@A1', '@dz2026', '@XFD1048576', '@R1C1', '@2026', '@1.5', '@1e5', '@TRUE', '@false']) expect([text, startsSpreadsheetFormula(text)]).toEqual([text, true]);
  });
  it('any other text is not a formula', () => {
    for (const text of ['', 'Boutique @demo', 'a=b', 'contact@example.com', 'Robe - S', '0555123456', "'=1"]) expect([text, startsSpreadsheetFormula(text)]).toEqual([text, false]);
  });
});
