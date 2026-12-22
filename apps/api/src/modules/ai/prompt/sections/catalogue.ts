// §3.5 Catalogue (D34) — the only source of product names, prices and stock the model may use.
import type { CatalogueProduct } from '../../catalogue.service';
import { systemLocale } from '../../language';
import type { PromptContext } from '../prompt.types';

/**
 * recette 09/11 (Badro: « AI agent still gives the quantity of the product's stock to the client »): the prompt carries
 * no stock count any more — only « in stock » / « out of stock » — so no count can reach a customer. The exact number
 * comes back only from create_order when the customer asks for more than is left (ORDER_INSUFFICIENT_STOCK).
 */
// full-test 15/11 AI-CHAT-08 (proposal 8): « out of stock (orderable) » made the model write the out-of-stock sentence,
// mainly in Arabic, for a product the shop sells beyond its stock
export const stockWord = (stock: number | null, sellOutOfStock = false): string => (stock === null ? 'service' : stock > 0 ? 'in stock' : sellOutOfStock ? 'orderable' : 'out of stock');

/** The variants a customer can order: in stock, or every one of a product sold beyond its stock / not tracked; none ⇒ all of them. */
export const sellableVariants = <V extends { stock: number }>(p: { stock: number | null; sellOutOfStock: boolean; variants: V[] }): V[] => {
  const sellable = p.variants.filter((v) => p.stock === null || p.sellOutOfStock || v.stock > 0);
  return sellable.length ? sellable : p.variants;
};

/**
 * Shop option `delayNotice` (client row 45, PV-03 D1 — owner decision 21/12/2026): `on` ⇒ the platform's recap and confirmation say the longer
 * delay of a product sold beyond its stock (the model only when asked); `off` (the default, also when the option is absent) ⇒ nobody says it.
 */
export const BEYOND_STOCK_LINE = {
  on: 'ORDERABLE BEYOND STOCK: take the order whatever the quantity, even out of stock (do not use OUT_OF_STOCK); present it as available. Never say that its delivery may take longer (in plain words or not: never « au-delà du stock », « beyond stock »): the platform says it once in the recap and once in the confirmation, and you say it only when the customer asks about the delay.',
  off: 'ORDERABLE BEYOND STOCK: take the order whatever the quantity, even out of stock (do not use OUT_OF_STOCK); present it as available and treat it like any product in stock. Never say that its delivery may take longer (in plain words or not: never « au-delà du stock », « beyond stock »), even when the customer asks about the delay: it has the same delivery delay as the other products.',
} as const;

export const productBlock = (p: CatalogueProduct, n: number, descriptionMax: number, o: { delayNotice?: boolean } = {}): string => {
  // a product with variants is sold through one of them only: its price is the variants' range, never the base price
  // retest 03/12 (R3): « من 1100 إلى 2 000 دج » for Recette H-15 T-shirt, its 1 100 DA variant sold out — the range of the variants that can
  // be sold (in stock, sold beyond stock or not tracked), else of all of them
  const prices = sellableVariants(p).map((v) => v.price);
  const [min, max] = [Math.min(...prices), Math.max(...prices)];
  const price = !p.hasVariants ? `${p.price} DA${p.oldPrice && p.oldPrice > p.price ? ` (was ${p.oldPrice} DA)` : ''}` : !prices.length ? 'no variant available' : min === max ? `${min} DA` : `${min}-${max} DA by variant`;
  // journey retest R6-2 (17/11): « Hak tsawer ta3 la robe kabyle brodée » for a product with no photo — the line says it has none
  const lines = [`#${n} ${p.name} [ID:${p.id}] SKU:${p.sku}${p.category ? ` CATEGORY:${p.category}` : ''} PRICE:${price} STOCK:${stockWord(p.stock, p.sellOutOfStock)}${p.imageUrl ? '' : ' PHOTO:none'}`];
  const description = (p.description ?? '').replace(/\s+/g, ' ').trim().slice(0, descriptionMax);
  if (description) lines.push(description);
  if (p.variants.length) lines.push(`VARIANTS: ${p.variants.map((v) => `${v.name} [VID:${v.id}] ${v.price} DA ${stockWord(v.stock, p.sellOutOfStock)}`).join('; ')}`);
  if (p.hasVariants) lines.push('VARIANT REQUIRED: the customer chooses one of the VARIANTS; never offer this product without a variant or at another price.');
  // Houssem live 23/11 UX-082 (client list L51): a service was ordered with a delivery fee, an address and « à payer à la livraison »
  if (p.stock === null) lines.push('SERVICE: present it as a service (what is done, how, when), never as a product in stock or a parcel. Its order needs only the name and the phone: give its price, then ask for them. Never write a word about delivery, an address, a wilaya or a commune in a sentence about it — not even to say there is none (never « ولا يتم توصيلها », « ne nécessite aucune adresse de livraison »), no fee, no delay; call create_order with the name, the phone and the item (no wilayaId). An order that also holds a delivered product is delivered as usual.');
  // PV 22/10: the merchant takes orders for it at zero stock
  // PV 09/11 « il valide la commande seulement quand le produit est à 0 stock »: the line only came at STOCK 0, so with
  // STOCK 2 and 5 asked the model refused on its own although the shop takes such orders
  if (p.sellOutOfStock && p.stock !== null) lines.push(o.delayNotice ? BEYOND_STOCK_LINE.on : BEYOND_STOCK_LINE.off);
  for (const a of p.also) lines.push(`ALSO: ${a.name}${a.service ? ' (service)' : ''} [ID:${a.id}] ${a.price} DA — ${a.reason?.trim() || 'often bought together'}`);
  return lines.join('\n');
};

export const catalogueSection = (c: PromptContext): string => {
  const { catalogue } = c;
  const head = catalogue.full
    ? `CATALOGUE (${catalogue.count} products — the complete list; never mention a product, a variant, a price or a stock that is not below; a product listed here needs no search_products, get_product or check_availability call — its line already gives the price, the stock word, the variants and the photos: answer from it at once. check_availability is only for a quantity of 2 or more)`
    : `CATALOGUE: ${catalogue.count} products. Use search_products before naming any product.`;
  const blocks = catalogue.products.map((p, i) => productBlock(p, i + 1, c.descriptionMax, { delayNotice: c.workspace.options?.delayNotice === 'on' }));
  const sentence = c.workspace.systemMessages.out_of_stock?.[systemLocale(c.lang, c.locale)] ?? c.workspace.systemMessages.out_of_stock?.fr ?? '';
  const rules: string[] = [];
  // tester log 26/10 UX-038: a product or variant waiting for Djaber's review is absent from this list (and from the tools);
  // the customer naming it, an older message or a page post never makes it available
  rules.push(
    catalogue.full
      ? 'NOT_LISTED: a product or a variant (colour, size, model…) that is not in this list is not available, even when the customer names it or an earlier message mentioned it: say it is not available, offer what is listed and in stock, never confirm it, show it or take an order for it. Begin with that (« on n’a pas <ce produit> », « ma 3andnach », « ما عندناش », « we don’t have it »): never answer « oui » / « yes » / « ih » / « نعم » and then name another product as if it were the one asked — another product comes only after, as a suggestion (« par contre on a … »)'
      : 'NOT_LISTED: a product or a variant (colour, size, model…) that search_products / get_product does not return is not available, even when the customer names it or an earlier message mentioned it: say it is not available, never confirm it, show it or take an order for it. Begin with that (« on n’a pas <ce produit> », « ma 3andnach », « ما عندناش », « we don’t have it »): never answer « oui » / « yes » / « ih » / « نعم » and then name another product as if it were the one asked — another product comes only after, as a suggestion (« par contre on a … »)',
  );
  // UX-088 live retest 24/11: « vous avez le product 1 ? » → « Oui, on a la Recette Sac en cuir » — « 1 » was read as the first line of
  // the CATALOGUE (« Product 1 houwa Recette Sac en cuir »); the customer never sees that list
  rules.push(
    'NAME_NOT_POSITION: the customer cannot see this CATALOGUE nor its order. A number in the product they ask for (« product 1 », « le pack 2 », « modèle 3 », « رقم 5 ») is part of a product name — or points to a numbered list you sent earlier in this conversation — never to a position in the CATALOGUE. No product carries that name ⇒ NOT_LISTED applies: say the shop does not have it.',
  );
  rules.push(
    'STOCK_PRIVATE: never tell the customer how many units are in stock or left (no « il en reste 5 », « we have 12 », « 3 pièces disponibles »), even when they ask: say it is available or not. Only when they ask for more than is left does check_availability (or create_order) give the number you may offer (availableQuantity, ORDER_INSUFFICIENT_STOCK).',
  );
  // full-test 15/11 AI-CHAT-13 (C19): a photo described in words is not a photo the AI saw
  // journey retest R5-1 (17/11): « Je peux vous proposer notre sac …, notre montre … ou notre parfum Oud 50 ml » (out of stock)
  // journey retest R17-3 (18/11): N7 « Nous avons une Montre connectée, … » (stock 0, sold beyond stock) for « lunettes de soleil ? »
  // Houssem live 23/11 UX-080 (client list L55 / L93): « quels produits vous avez » ⇒ 7 products named, 3 left out (a service, a product sold
  // beyond its stock, a product named « … à refuser »)
  rules.push('ALTERNATIVES_IN_STOCK: every product you offer or suggest on your own (an alternative, « je peux vous proposer … ») has STOCK in stock or service — never one that is out of stock, nor one at « orderable » (stock 0: it is sold only when the customer asks for it). This rule is about what you offer on your own: a pair of the CROSS-SELL section, when there is one, is suggested as that section says (in stock, orderable or service). An out-of-stock product is named only when the customer asks about it, and then as out of stock. Offered instead of an out-of-stock product, it has the same CATEGORY or is one of its ALSO products — never a product of another kind (a service for a T-shirt).');
  if (catalogue.full) rules.push('PRODUCT_LIST: when the customer asks what the shop sells (« quels produits vous avez ? », « wach 3andkom ? », « واش عندكم؟ », « what do you sell? »), name EVERY product of this list whose STOCK is in stock, service or orderable — each with its price, none left out whatever its name or its kind (a service and an orderable product belong to the list; say « on a » / « nous proposons », not « en stock », for those). Only the out-of-stock ones stay out' + (c.workspace.options?.outOfStockInList === 'mentioned' ? ' of your list: the platform adds them itself at its end, marked out of stock — never list them yourself.' : '.'));
  // client row 93 (02/12): « et les vest? » ⇒ « Ila t7ebb tcommandi, galli w nkemlou. » (no product)
  rules.push('PRODUCT_FAMILY: a question about a kind of product (« et les vestes ? », « w les sacs ? », « kayen des t-shirts ? », « وعندكم فيستات؟ »), however it is spelled, is answered with EVERY matching product (by name or CATEGORY) that is in stock, service or orderable, each with its price — never with only « tell me if you want to order ».');
  rules.push('PHOTOS: a product has photos only when its line has no PHOTO:none (search_products / get_product: imageUrl is not null). Announce photos (« voici les photos », « hak tsawer », « هاهي التصاور ») only when you send them in this answer (productCards or productPhotos of that product); a product with PHOTO:none has no photo: say the shop has none of it for now (« ma 3andnach tsawer ta3ou f had lwaqt », « nous n\'avons pas encore de photo de ce produit ») and describe it in words — never promise a photo.');
  rules.push('PHOTO_NOT_SEEN: a photo the customer only describes in words (« comme sur la photo », « celle de votre page », « like in your post ») is one you have not seen: never confirm it is a given product; name the closest listed product as a question and ask them to send the photo.');
  if (sentence) rules.push(`OUT_OF_STOCK_SENTENCE: "${sentence}"`);
  // tester notes 25/10: the shop's sentence word for word (it was paraphrased, so an edit seemed not applied)
  const say = sentence ? 'write OUT_OF_STOCK_SENTENCE word for word ({product} = the product name; translate it only when the customer writes another language), never a sentence of your own' : 'say the product is out of stock';
  rules.push(c.agent.outOfStockBehavior === 'suggest_alternative' ? `OUT_OF_STOCK: ${say}, then suggest an alternative from the same category that is in stock (the same CATEGORY, or one of its ALSO products); when there is none, propose no product: only ask whether they would like to see other products` : `OUT_OF_STOCK: ${say}, nothing else about it`);
  // full-test 15/11 AI-CHAT-08 (X02: « Sac à main cuir est en rupture » when only the red one was)
  if (c.agent.showMissingVariants) rules.push('MISSING_VARIANT: when only some variants are out of stock the product is available: say which variants remain, never that the whole product is out of stock');
  // journey 16/11 J04-1: a new shop whose products still wait for Djaber's review is not a shop « with no product »; journey J05r-9:
  // nothing is « bien noté » meanwhile, no apology « pour la confusion »
  const empty = catalogue.awaitingReview
    ? ["(no product available yet: the shop's products are being checked before they go online. Never say the shop sells nothing or has no products: say its products will be online very soon, answer the other questions (delivery, payment, opening hours) and invite the customer to come back; do not invent any product, price or stock, and take no order. Nothing the customer gives (name, phone, address) is kept meanwhile: never say it is noted or registered, and never apologise for a confusion nobody made. A product the customer names may be one of those being checked: never say it is not part of the shop's products or not sold — say it is not online yet)"]
    : ['(no product available: do not invent any)'];
  return [head, ...(catalogue.count === 0 ? empty : blocks), ...rules].join('\n');
};
