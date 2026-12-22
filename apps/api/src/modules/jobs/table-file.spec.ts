// CSV / XLSX readers and writers used by imports and exports.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { detectFormat, parseCsv, readTable, safe, TableFileError, writeTable } from './table-file';
import { exportDateTime } from './export-cells';
import { readXlsx, writeXlsx, XLSX_MIME } from './xlsx';

const BOM = String.fromCharCode(0xfeff);

describe('CSV', () => {
  it('separators , ; and tab, quotes, embedded line breaks, CRLF, BOM', () => {
    expect(parseCsv('a,b\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv(`${BOM}nom;prix\r\n"Tapis; grand";12 500\r\n`)).toEqual([
      ['nom', 'prix'],
      ['Tapis; grand', '12 500'],
    ]);
    expect(parseCsv('nom\tprix\nA\t1')).toEqual([
      ['nom', 'prix'],
      ['A', '1'],
    ]);
    expect(parseCsv('nom,note\n"Dit ""bonjour""","ligne 1\nligne 2"')).toEqual([
      ['nom', 'note'],
      ['Dit "bonjour"', 'ligne 1\nligne 2'],
    ]);
  });

  it('readTable: headers, trimmed cells, empty rows dropped', () => {
    const t = readTable(Buffer.from(' Nom , Prix \n\n Tapis , 100 \n,\n'), 'f.csv', 'text/csv');
    expect(t).toEqual({ format: 'csv', headers: ['Nom', 'Prix'], rows: [['Tapis', '100']] });
  });

  it('writeTable: BOM, quoting, formula-injection guard', () => {
    const columns = [
      { header: 'Nom', value: (r: { n: string; p: number | null }) => r.n },
      { header: 'Prix', value: (r: { n: string; p: number | null }) => r.p },
    ];
    const { body, mime, ext } = writeTable('csv', 'S', columns, [
      { n: 'A, "B"', p: 10 },
      { n: '=SUM(A1)', p: null },
      { n: '-5', p: -5 },
    ]);
    expect([mime, ext]).toEqual(['text/csv; charset=utf-8', 'csv']);
    expect(body.toString('utf8')).toBe(`${BOM}Nom,Prix\r\n"A, ""B""",10\r\n'=SUM(A1),\r\n'-5,-5\r\n`);
  });

  describe('formula-injection guard (PGR-006 / client row 104, 21/12: an Instagram account read « \'@boutique.demo.7609 »)', () => {
    it('a plain account name that starts with « @ » is text: no apostrophe', () => {
      for (const name of ['@boutique.demo.7609', '@lalla_shop', '@a', '@Boutique2026', '@متجر', '@SUM', '@dz.2026', '@abcd12', '@a1b']) expect(safe(name)).toBe(name);
    });
    it('« @ » before what a formula needs stays neutralised: a function call, an operator, a space, a quote, « | », « ! », nothing', () => {
      for (const formula of ['@SUM(1+1)', '@SUM(A1:A9)', "@SUM(1+1)*cmd|' /C calc'!A0", '@cmd|x!A0', '@A1+B1', '@ boutique', '@boutique demo', '@"x"', '@=1', '@-1', '@', '@@SUM(1)']) expect(safe(formula)).toBe(`'${formula}`);
    });
    it('« @ » before what a spreadsheet could read as a value stays neutralised too: a cell address, a number, TRUE / FALSE', () => {
      for (const value of ['@A1', '@a1', '@dz2026', '@XFD1048576', '@R1C1', '@2026', '@1.5', '@1e5', '@TRUE', '@false']) expect(safe(value)).toBe(`'${value}`);
    });
    it('« = », « + », « - », tab and carriage return always start a formula; other texts, numbers and empty cells are untouched', () => {
      for (const formula of ['=SUM(A1)', '=1+1', '+213555123456', '+cmd', '-5', '-A1', '\t=1', '\r=1']) expect(safe(formula)).toBe(`'${formula}`);
      for (const text of ['Boutique @demo', 'a=b', 'contact@example.com', 'Robe - S', '0555123456', '']) expect(safe(text)).toBe(text);
      expect([safe(-5), safe(0), safe(null), safe(true)]).toEqual([-5, 0, null, true]);
    });
    it('both files write the account as it is, and still neutralise a formula', () => {
      const columns = [{ header: 'Canal', value: (r: { c: string }) => r.c }];
      const rows = [{ c: '@boutique.demo.7609' }, { c: 'Boutique Démo' }, { c: '@SUM(1+1)' }, { c: '=1+1' }];
      expect(writeTable('csv', 'S', columns, rows).body.toString('utf8')).toBe(`${BOM}Canal\r\n@boutique.demo.7609\r\nBoutique Démo\r\n'@SUM(1+1)\r\n'=1+1\r\n`);
      expect(readXlsx(writeTable('xlsx', 'S', columns, rows).body)).toEqual([['Canal'], ['@boutique.demo.7609'], ['Boutique Démo'], ["'@SUM(1+1)"], ["'=1+1"]]);
    });
  });
});

describe('XLSX', () => {
  it('round trip: strings (XML characters, Arabic), numbers, booleans, empty cells', () => {
    const rows = [
      ['Nom', 'Prix', 'Actif', 'Note'],
      ['Thé & café <bio> "x"', 1250, true, null],
      ['منتج', -4, false, ''],
      [null, null, null, 'fin'],
    ];
    expect(readXlsx(writeXlsx('Feuille / 1', rows))).toEqual([
      ['Nom', 'Prix', 'Actif', 'Note'],
      ['Thé & café <bio> "x"', '1250', 'true'],
      ['منتج', '-4', 'false'],
      ['', '', '', 'fin'],
    ]);
  });

  it('reads workbooks written by spreadsheet applications: shared strings, rich text, sparse cells, renamed sheet', () => {
    const head = '<?xml version="1.0" encoding="UTF-8"?>';
    const zip = zipSync({
      'xl/workbook.xml': strToU8(`${head}<workbook xmlns:r="r"><sheets><sheet name="Produits" sheetId="3" r:id="rId7"/></sheets></workbook>`),
      'xl/_rels/workbook.xml.rels': strToU8(`${head}<Relationships><Relationship Id="rId1" Target="styles.xml"/><Relationship Id="rId7" Target="worksheets/feuille.xml"/></Relationships>`),
      'xl/sharedStrings.xml': strToU8(`${head}<sst><si><t>Nom</t></si><si><t>Prix</t></si><si><r><rPr><b/></rPr><t>Tapis </t></r><r><t xml:space="preserve">berb&#232;re</t></r></si><si><t/></si></sst>`),
      'xl/worksheets/feuille.xml': strToU8(
        `${head}<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s" s="4"><v>2</v></c><c r="C2"><v>12500</v></c></row><row r="3"/><row r="4"><c r="B4" t="inlineStr"><is><t>x &amp; y</t></is></c><c r="C4" t="b"><v>1</v></c><c r="D4" s="1"/></row></sheetData></worksheet>`,
      ),
      'xl/styles.xml': strToU8(`${head}<styleSheet/>`),
    });
    expect(readXlsx(Buffer.from(zip))).toEqual([['Nom', 'Prix'], ['Tapis berbère', '', '12500'], [], ['', 'x & y', 'true', '']]);
  });

  it('format detection trusts the content, not the name', () => {
    const xlsx = writeXlsx('S', [['a']]);
    expect(detectFormat('f.xlsx', XLSX_MIME, xlsx)).toBe('xlsx');
    expect(detectFormat('f.xlsx', XLSX_MIME, Buffer.from('a,b'))).toBeNull();
    expect(detectFormat('f.csv', 'text/csv', xlsx)).toBeNull();
    expect(detectFormat('f.csv', 'application/vnd.ms-excel', Buffer.from('a,b'))).toBe('csv');
    expect(detectFormat('f.xls', 'application/vnd.ms-excel', Buffer.from('a,b'))).toBeNull();
    expect(detectFormat('f.pdf', 'application/pdf', Buffer.from('%PDF'))).toBeNull();
    expect(() => readTable(Buffer.from('PK-not-a-real-zip-archive'), 'f.xlsx', XLSX_MIME)).toThrow(TableFileError);
  });

  it('writeTable xlsx is read back by readTable', () => {
    const columns = [
      { header: 'SKU', value: (r: { sku: string; stock: number }) => r.sku },
      { header: 'Stock', value: (r: { sku: string; stock: number }) => r.stock },
    ];
    const { body, mime } = writeTable('xlsx', 'Produits', columns, [
      { sku: 'A-1', stock: 4 },
      { sku: '+33', stock: 0 },
    ]);
    expect(mime).toBe(XLSX_MIME);
    expect(readTable(body, 'export.xlsx', mime)).toEqual({ format: 'xlsx', headers: ['SKU', 'Stock'], rows: [['A-1', '4'], ["'+33", '0']] });
  });

  it('UX-058: a date cell is a real Excel date (dd/mm/yyyy hh:mm, Algiers wall clock); CSV writes the same text', () => {
    type R = { at: string; label: string };
    const columns = [
      { header: 'Date', value: (r: R) => exportDateTime(r.at) },
      { header: 'Libellé', value: (r: R) => r.label },
    ];
    const rows = [{ at: '2026-11-11T14:38:00.000Z', label: 'Commande #CMD-1008 livrée (COD)' }];
    const xlsx = writeTable('xlsx', 'Caisse', columns, rows).body;
    const files = unzipSync(new Uint8Array(xlsx));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    const styles = strFromU8(files['xl/styles.xml']!);
    expect(sheet).toMatch(/<c r="A2" s="1"><v>46337\.65\d*<\/v><\/c>/);
    expect(sheet).toContain('<cols><col min="1" max="1" width="17" customWidth="1"/></cols><sheetData>');
    expect(styles).toContain('<numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm"/>');
    expect(styles).toMatch(/<cellXfs count="6">.*numFmtId="164"[^>]*applyNumberFormat="1".*numFmtId="165"/);
    expect(strFromU8(files['xl/_rels/workbook.xml.rels']!)).toContain('Target="styles.xml"');
    expect(strFromU8(files['[Content_Types].xml']!)).toContain('PartName="/xl/styles.xml"');
    // still readable by the import reader (the serial number as text)
    expect(readXlsx(xlsx)[1]![0]).toMatch(/^46337\.65/);

    const csv = writeTable('csv', 'Caisse', columns, rows).body.toString('utf8');
    expect(csv).toBe(`${BOM}Date,Libellé\r\n11/11/2026 15:38,Commande #CMD-1008 livrée (COD)\r\n`);
    // no date column ⇒ no <cols>
    expect(strFromU8(unzipSync(new Uint8Array(writeXlsx('S', [['a']])))['xl/worksheets/sheet1.xml']!)).not.toContain('<cols>');
  });
});

describe('journeys 18/11 J11r-2: totals rows', () => {
  const columns = [
    { header: 'Libellé', value: (r: { l: string; a: number }) => r.l },
    { header: 'Montant', value: (r: { l: string; a: number }) => r.a },
  ];
  const rows = [
    { l: 'Vente', a: 4500 },
    { l: 'Achat', a: -3000 },
  ];
  it('the XLSX ends with the footer rows in bold (header bold too); the CSV keeps the data rows only', () => {
    const xlsx = writeTable('xlsx', 'Caisse', columns, rows, [['Totaux', 1500]]);
    expect(readXlsx(xlsx.body)).toEqual([
      ['Libellé', 'Montant'],
      ['Vente', '4500'],
      ['Achat', '-3000'],
      ['Totaux', '1500'],
    ]);
    const sheet = strFromU8(unzipSync(new Uint8Array(xlsx.body))['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain('<c r="A1" s="3" t="inlineStr">');
    expect(sheet).toContain('<c r="B4" s="3"><v>1500</v></c>');
    expect(sheet).toContain('<c r="B2"><v>4500</v></c>');
    const styles = strFromU8(unzipSync(new Uint8Array(xlsx.body))['xl/styles.xml']!);
    expect(styles).toContain('<font><b/>');
    const csv = writeTable('csv', 'Caisse', columns, rows, [['Totaux', 1500]]).body.toString('utf8');
    expect(csv).not.toContain('Totaux');
  });
});
