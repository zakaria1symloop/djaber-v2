// Builds PLAN-TEST-CDC.html (printed to PDF by plan-test-cdc.pdf.mjs): the manual test plan that follows the modules of the
// cahier des charges (CDC-2025-CHATBOT-PREMIUM-V2), super admin included. Version online: 7dec4f46 (22/12/2026).
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));

// cdc = what the CDC asks · test = checks, each with its expected result · diff = decided differences (not defects)
// fixed = corrected in the version of 22/12, to confirm · hand = needs the real service (real model, Messenger, courier, payment)
const modules = [
  {
    ref: `CDC §6.1 · UC01`, name: `Réception et analyse IA`, min: 60,
    menu: `« IA & CANAUX » › « Pages connectées », « Agents IA » (Configuration, chat de test, Insights) · « Boîte de réception » · Paramètres › « Messages système »`,
    cdc: [
      `Messages received from Messenger in real time; text, images, attachments, stickers, audio; several pages; a queue under load; no message handled twice; history kept 12 months.`,
      `Understanding: intention, details (size, colour), French, Arabic, darija and mixes, the thread of the conversation.`,
      `Classification: sale, information, order follow-up, complaint, greeting, other — each with its action.`,
      `Replies written by the AI, tone adapted, texts the admin can edit, rich messages (buttons, cards), a reply delay of 1–3 s.`,
    ],
    what: `A customer writes to the shop's Facebook page or Instagram account. The message lands in the platform, the agent of that page reads it with the shop's validated catalogue, and answers in the customer's language. The platform itself writes the parts that must be exact (product list, recap, confirmation, order status); the model writes the rest.`,
    test: [
      `Connect a test Facebook page and its Instagram account. Send a message from a personal account: it appears in « Boîte de réception » under the right page within a few seconds, without reloading.`,
      `Send three short messages within 3 seconds: ONE answer covers the three, not three answers.`,
      `Send a photo, a voice note, then a sticker and a file. Photo and voice are understood (module 2). For the sticker and the file the customer gets one polite sentence saying the format is not read — not an error, not silence.`,
      `Ask the same question in French, Arabic, darija in Arabic letters, darija in Latin letters (« wach kayen … ») and English: each answer is in the customer's language and script.`,
      `Sale: « je veux acheter … », « c'est combien ? », « kayen ? ». The product, price and availability come from the shop's catalogue. Nothing is invented: every product and price named exists in « Produits ».`,
      `Details: « taille 42 rouge » picks the right variant and its own price and stock.`,
      `« Quels produits vous avez ? »: every product that can be ordered is named with its price; a refused or waiting product is not.`,
      `Information: delivery price for a wilaya, payment modes, opening hours, a question answered in the agent's FAQ. The answer is the shop's own figure or text.`,
      `Follow-up: « où est ma commande ? » gives the status of the customer's own orders (module 4).`,
      `Complaint: « produit cassé, je veux un remboursement ». The AI does not argue: it tells the customer the team takes over, and the conversation appears in « File d'attente » with its reason.`,
      `Greeting and thanks: a short polite answer, no sales push.`,
      `A message that means nothing, or a subject the shop does not cover: the AI asks to clarify, then hands over. It never makes up an answer. The case is listed in the agent's « Insights ».`,
      `Product card: a question about one product sends its card with photo and price. No card for a product that cannot be ordered.`,
      `Reply delay: agent › Configuration › Comportement. Time 5 answers at 3 s and 5 at 1 s; write the times down.`,
      `Paramètres › « Messages système »: change the welcome and the handoff text; the customer receives the new text.`,
      `With 0 credit the AI stops answering; the shop sees a banner and a notification saying why.`,
    ],
    diff: [
      `Instagram direct messages are included (Phase 2), although the CDC left Instagram out.`,
      `No « sentiment » label and no 0–100 % confidence figure on screen. The agent's « Insights » list what was unclear, unknown or handed over.`,
      `The number of pages is the plan's limit, not a fixed 10.`,
      `Stickers, videos and files are stored and shown in the inbox but not analysed.`,
    ],
    fixed: [
      `A line of the product list naming a product the shop does not sell is removed by the platform (rows 55 / 93).`,
      `A product card is no longer sent for a product that cannot be ordered (row 94).`,
      `« CMD-1002 (20/12/2026) »: the year is written; the product name of an order is the catalogue's, not the model's spelling (row 100).`,
    ],
    hand: [`Everything about the REAL model and the real Messenger: invented products, the order of text and cards on a phone, the reply time (last measure 14/12: 6.4 s on average; the « under 3 s » of PV-01 is a question for the direction).`],
  },
  {
    ref: `CDC §6.2 · Phase 2 (notes vocales)`, name: `Reconnaissance d'images et notes vocales`, min: 30,
    menu: `Agent › Configuration › Capacités (« Reconnaissance d'images », « Notes vocales ») · chat de test · Messenger / Instagram`,
    cdc: [
      `The customer sends a photo; the system reads visible text, finds the product in the catalogue and scores the match.`,
      `Blurry photo → ask for another; product not found → offer similar ones; several products → ask which; confidence under 70 % → no firm answer.`,
    ],
    what: `The agent looks at the customer's photo and compares it with the shop's product photos and names. Above the confidence threshold it answers as if the product had been named; under it, it says what it sees and asks. A voice note is turned into text first, then handled as a written message.`,
    test: [
      `Send the exact photo of a product of the shop: the AI names that product with its price.`,
      `Send a photo of a similar article the shop does not sell: the AI says what the photo shows, gives no price for it, and offers the closest products of the shop or asks what is needed.`,
      `Send a blurry photo: the AI asks for a new one.`,
      `Send a photo with two different products of the shop: the AI asks which one.`,
      `Send a screenshot of a product with its reference written on it: the reference is used to find the product.`,
      `Send a voice note in French, then in darija: the answer fits what was said; the inbox shows the audio player and the text heard.`,
      `Switch « Reconnaissance d'images » off on the agent, send a photo: the AI asks the customer to describe the product. Same for voice notes switched off: one polite sentence.`,
      `Credits: a photo costs 5 credits, a voice note 3, a text 1 (Paramètres › Crédits).`,
    ],
    diff: [
      `No separate OCR / vision service: one multimodal AI model does the reading and the matching. The 70 % rule is kept.`,
      `The image tool of the super admin can be switched per capability (module 17, « Fournisseurs IA » › routes).`,
    ],
    fixed: [],
    hand: [`Whole module on the real model. The local test copy uses a fake model that cannot see.`],
  },
  {
    ref: `CDC §6.3 · §7.2 · UC02`, name: `Gestion des commandes`, min: 90,
    menu: `« Commandes » (liste, nouvelle commande, page commande, impression, import, export) · « Commandes non finalisées » · chat de test`,
    cdc: [
      `Workflow: draft → waiting for the customer → confirmed → paid → in preparation → shipped → in transit → delivered; returned; cancelled. A reminder to the customer after 1 h without answer.`,
      `Customer data checked: full name, phone (10 digits, 05 / 06 / 07), wilaya, commune, address.`,
      `Total = unit price × quantity + delivery fee − discount.`,
      `List with pages, filters (date, status, wilaya, payment, amount), search, sort, bulk actions, export. Order page: header, customer, products, delivery, payment, timeline, conversation, notes.`,
    ],
    what: `An order comes from the AI (the customer said « oui » to the recap), from a member typing it, or from an imported file. It goes « Nouvelle » → « Confirmée » → « En préparation » → « Expédiée » → « Livrée », or is cancelled or returned. Payment and delivery have their own status next to it. What can be edited depends on the status.`,
    test: [
      `Order by the AI to the end: the recap shows products, quantity, delivery fee, total; « oui » creates the order « Nouvelle » with the same figures; the customer gets the confirmation with the number.`,
      `Wrong data in the chat: phone of 8 digits, phone starting with 01, a wilaya that does not exist, no address. The AI asks again for that field only and creates nothing meanwhile.`,
      `Change the order (quantity, product) and cancel it in the chat while it is « Nouvelle »; ask the same once it is « Confirmée »: the AI hands over to the team.`,
      `Create by hand: home, courier office (stop desk), service; simple product and variant; discount; deposit. Total = products + delivery − discount, on the form, the list and the order page.`,
      `Walk the whole path; at each step check the status, the stock (reserved at « Nouvelle », out at « Confirmée », back on cancel) and the history line with who and when.`,
      `Cancel at each step; return after « Expédiée », with and without putting the units back in stock.`,
      `Edit items, contact, address and note at each status: all while new / confirmed / in preparation; items locked once shipped; read only when delivered, cancelled or returned (notes still allowed).`,
      `Stock 8, order of 5: raise it to 8 (accepted), to 9 (refused, the message gives the figures).`,
      `The list: tabs by status, filters (date, payment, delivery, source, wilaya, amount), search by number, name, phone; the filters stay in the address after a reload; 20 / 50 / 100 rows.`,
      `Select several orders: change status, send to the courier, export. The result says, order by order, done or refused and why.`,
      `Export Excel and PDF; print one order. Open the files: same figures as the screen.`,
      `Import a file of orders: home and office rows, a file with errors (each bad row says why), the same file twice.`,
      `Reminder: start an order in the chat and stop before « oui »: one reminder after 1 h. « Commandes non finalisées » shows the row with what was wanted and why it stopped.`,
      `After « Livrée »: the customer receives the review question with 5 buttons; answer 5, then 2 on another order; the order page shows « Avis du client ».`,
    ],
    diff: [
      `The statuses are the platform's own (7 + payment status + delivery status) instead of the 10 of the CDC. « Paid » is the payment status; « in transit » is the delivery status.`,
      `69 wilayas (law 26-06), not 58. Landline numbers (02 / 03 / 04) are accepted as well.`,
      `Paying is not a step of the order: cash on delivery is the default, the online link is optional (module 5).`,
      `No reminder after 24 h outside the conversation window (Meta rule). Reminders: 1 h and 23 h after the customer's last message.`,
    ],
    fixed: [
      `Row 88: « Commandes non finalisées » makes one row per request of the customer by default (shop option: one row per conversation).`,
      `Row 80: an imported office order stays an office order; « bureau », « stop desk », « مكتب » are understood; the ZR Express export is accepted back.`,
      `Rows 85 / 87 / 104: lists no longer stop at 100 without saying so; the Client filter names the client; no stray apostrophe before an Instagram name in the export.`,
      `At delivery the customer receives one message (« est bien livrée » + the review question), not two.`,
    ],
    hand: [`The reminders at 1 h and 23 h need real waiting time or the real Messenger.`],
  },
  {
    ref: `CDC §6.4 · UC04 · UC05`, name: `Intégration livraison`, min: 75,
    menu: `« Livraison & suivi » · « Transporteurs » · « Tarifs » · page de suivi envoyée au client · étiquettes · Paramètres › Options`,
    cdc: [
      `Couriers Yalidine and ZR Express: rates, parcel creation, tracking number and label, status updates by webhook.`,
      `The delivery fee is shown to the customer; free delivery above an amount; a local grid when the courier does not answer.`,
      `Tracking sent to the customer, the admin told; the customer can ask « où est ma commande ? ».`,
      `Failed delivery: wrong address, customer unreachable (3 tries then return), refusal, damaged parcel — each with its action and notification.`,
    ],
    what: `A confirmed order becomes a parcel at a courier account of the shop (ZR Express, Yalidine / Guepex, EcoTrack companies) or is delivered by the shop itself (« Livraison propre »). The price the customer pays comes from the shop's own grid per wilaya, home and office. The courier then reports each step; the customer gets a message and a tracking page.`,
    test: [
      `« Transporteurs »: add an account, « Tester la connexion », make it the default. A wrong key is refused with a readable reason.`,
      `« Tarifs »: home and office price per wilaya, free delivery above an amount. The order form, the AI's recap and the order page use the same price.`,
      `Send one confirmed order: the dialog is prefilled with the order's address or office, the amount to collect = the total. The order shows the courier, the tracking number, the label to print.`,
      `Send several orders at once from the list: each one is listed as sent or refused with its reason.`,
      `Follow a parcel: created, picked up, in transit, out for delivery, delivered. At each step the order, the delivery status and the customer's message follow. Open the tracking link as the customer.`,
      `Failed delivery (unreachable, refused, wrong address): the order shows the reason, the shop is notified, a new attempt is possible; then a return, with and without putting the units back in stock.`,
      `Cancel a parcel before pickup; change the courier of an order; the address is locked while a parcel exists.`,
      `« Où est ma commande ? » in the chat with no order, one order, several orders, a shipped order: each order with its number, date, state and its tracking link once shipped.`,
      `« Livraison propre »: mark shipped, delivered, returned with no courier.`,
      `Paramètres › Options › « Envoi automatique au transporteur »: with automatic send on, « Seulement à la confirmation » sends when « Confirmer » is clicked; « Toute commande confirmée » also sends an order created directly as confirmed.`,
      `Paramètres › Options › « Passage à Expédiée »: « À la création du colis » (default) — the order is « Expédiée » and the customer is told « en route » at once. « Au ramassage par le transporteur » — the order waits « En préparation », the message leaves at pickup, and the AI says « en préparation » meanwhile.`,
    ],
    diff: [
      `ZR Express and EcoTrack companies first (Phase 2), Yalidine / Guepex as well. Own delivery added.`,
      `The customer's price is always the shop's grid. The courier's live rate is shown to the shop for information (its margin), not to the customer.`,
      `The courier decides the number of attempts; the platform shows each failure and its reason and lets the shop retry or take the parcel back.`,
      `No SMS to the customer: messages go through Messenger / Instagram inside the 24-hour window.`,
    ],
    fixed: [
      `Automatic send: an order that gets no parcel now says why (order history line).`,
      `A parcel returned without restocking no longer reads « stock réintégré ». A shop that delivers itself no longer shows a delivery rate above 100 %.`,
      `The tracking page of an own delivery no longer speaks of « le transporteur ».`,
    ],
    hand: [`Real couriers: every real send creates a REAL parcel — decide before testing, cancel after. Row 110 (automatic send in the client's shop) can only be read there.`],
  },
  {
    ref: `CDC §6.5 · UC03`, name: `Paiements électroniques`, min: 45,
    menu: `Paramètres › « Plan & facturation » (paiement en ligne) · page commande › « Lien de paiement » · chat de test · « Caisse »`,
    cdc: [
      `Modes: Edahabia, CIB, cash on delivery.`,
      `A secure payment link sent in the conversation; the customer pays on the payment platform; the confirmation returns by callback; the order is updated; the customer is told.`,
      `No card data stored; signed callbacks; payment logs kept 5 years; refunds.`,
    ],
    what: `Cash on delivery is the default. The shop can also send a payment link for an order: the customer pays by CIB or Edahabia on Chargily's page, and the platform marks the order paid when Chargily confirms. The link is for the exact total and lives 15 minutes; one link at a time.`,
    test: [
      `Create a payment link from the order page (test mode), open it, pay with a test card: the order becomes « payée », a line enters « Caisse », the shop gets a notification, the customer gets the confirmation message.`,
      `Ask the AI « je veux payer par carte »: with online payment switched on, it sends the link; switched off, it says payment is on delivery.`,
      `Let a link expire (15 min) and pay nothing: the order stays unpaid; a new link can be created.`,
      `Fail a payment (test card refused): the order stays unpaid, the shop is told, the customer can retry or pay on delivery.`,
      `Create a second link for the same order: the first is replaced. Pay on the OLD link: the shop is told « Paiement en trop … à rembourser » instead of losing the payment.`,
      `Refusals: order already paid, cancelled, total 0 — each with a readable reason.`,
      `Deposit and partial payment typed by hand on an order: paid / partial / unpaid and « reste à payer » follow.`,
      `A delivered cash-on-delivery order: the amount enters « Caisse » at delivery; a return takes it back.`,
    ],
    diff: [
      `One payment gateway, Chargily Pay, carries both CIB and Edahabia (no direct SATIM / BaridiMob connection).`,
      `No automatic refund through the gateway: a refund is recorded by hand with its reason.`,
      `No fraud scoring. Signed callbacks and exact-amount check are in.`,
    ],
    fixed: [
      `A payment made on a replaced link is no longer lost: it is recorded and announced as an amount to refund.`,
      `Amounts in reminders read « 1 900 DA ».`,
    ],
    hand: [`Real Chargily in test mode: the page the customer sees, the return to the shop after paying.`],
  },
  {
    ref: `CDC §6.6`, name: `Cross-sell / Up-sell`, min: 45,
    menu: `« STOCK » › « Recommandations » › « Ventes croisées » · agent › Capacités « Proposer des produits complémentaires » · chat de test · Paramètres › Options`,
    cdc: [
      `Cross-sell (a complementary product) after the choice; up-sell (the higher version) before the confirmation; bundle (a pack at a reduced price) at the recap.`,
      `Suggestions from purchase history and from best sellers.`,
      `Admin: associations written by hand, automatic rules, on / off, at most 3 suggestions, A/B testing.`,
    ],
    what: `Rules tie two products: « related » (cross-sell), « higher version » (up-sell) or « pack » with an amount off. They are written by hand or found from past orders with « Générer ». The AI offers the related product after the choice, the higher version before the recap is confirmed; the platform itself offers the pack at the recap and one related product with the order confirmation.`,
    test: [
      `Write one rule of each type between two validated products. A pack whose discount is higher than a price is refused; the same pack the other way round is refused.`,
      `« Générer » on a shop with orders: rules appear with type and score; a second click within 10 minutes is refused with the waiting time in minutes.`,
      `Chat, cross-sell: choose the first product → the reply suggests the related one with its price. Say no → it is not pushed again.`,
      `Chat, up-sell: choose the basic product → the higher version is offered before the recap; never after the order.`,
      `Chat, pack: the recap carries the line « Pack : ajoutez … pour … DA au lieu de … DA. Écrivez « pack » … ». Answer « pack » → new recap with « Remise pack ». Answer « oui » → the order without the pack. Answer « non » → the recap again without the pack.`,
      `After « oui »: the confirmation ends with one offer « Pour compléter votre commande : … ».`,
      `Maximum 3 different suggestions, never the same twice. Paramètres › Options › « Suggestions de produits »: « Par commande » (default) — after an order the count starts again; « Par jour »; « Pour toute la conversation ».`,
      `Options › « Proposition du pack au récapitulatif »: « Au plus une fois toutes les 2 heures » (default) and « Une seule fois par commande ».`,
      `Switch a rule off, then the agent's capability off: nothing is suggested.`,
      `A related product that is out of stock is not suggested; one sold beyond its stock, or a service, is.`,
      `« Recommandations » shows for each rule how many times it was shown and how many orders followed.`,
    ],
    diff: [
      `No suggestion « from history » or « best sellers » at the moment of hesitation: suggestions come from the rules only (rules can be generated from past orders).`,
      `No A/B testing of recommendations.`,
    ],
    fixed: [
      `Row 86: a returning customer on Messenger received no suggestion any more (3 for the whole life of the conversation). The count now restarts after each order by default.`,
      `The wait message reads minutes, not « 599 ».`,
    ],
    hand: [
      `OPEN, found by Houssem on 22/12 (row 55, PV-03 D2): the real AI does not suggest a SERVICE tied by a rule (0 of 2), while it suggests products (4 of 4). Corrected and online since 22/12 11:45 (the AI is now told to suggest the service right after the choice); checked with the test model only — retest tests 5 and 5b online with the real AI.`,
      `Does the real AI offer the related product right after the choice, every time?`,
    ],
  },
  {
    ref: `CDC §6.7`, name: `IA : apprentissage et personnalisation (agents)`, min: 45,
    menu: `« IA & CANAUX » › « Agents IA » : assistant de création, Configuration, Versions, Insights, chat de test, lien de test public`,
    cdc: [
      `Continuous improvement: messages not understood analysed, operator feedback, new products known at once, local expressions.`,
      `Personalisation: returning customer recognised, preferences remembered, tone adapted, offers (birthday, loyalty).`,
    ],
    what: `The shop shapes its own agent: name, languages, tone, what it may do (orders, images, voice, suggestions), its FAQ, its rules for handing over to a human, opening hours. Every save makes a version that can be restored. « Insights » lists what the agent did not understand, so the shop adds the answer to the FAQ.`,
    test: [
      `Create an agent with the 5-step assistant (Identité, Connaissances, Comportement, Canaux, Test & activation) from a preset; it starts as a draft and needs a page to be activated.`,
      `Add a new product and validate it: the agent knows it at once in the test chat, with no retraining step.`,
      `Add a question and its answer to the FAQ: the agent gives that answer.`,
      `Change tone, formality and emojis: the next replies follow.`,
      `Handoff rules: write « toute demande de remboursement » → such a message is handed over.`,
      `Opening hours: outside them the customer receives the « hors horaires » message once.`,
      `« Insights »: an unclear question asked in the chat appears there; mark it handled.`,
      `« Versions »: change something, save, restore the version before: the old settings are back and a new version is created.`,
      `A returning customer: with the same account, start a second order: name, phone and address are proposed from the first, not asked again from zero.`,
      `One page = one agent: put a second agent on a page already taken; the screen explains what happens (applies to new conversations) or refuses with the reason.`,
      `Share the public test link: it opens a chat that creates no real order.`,
    ],
    diff: [
      `No automatic « learning »: the model is not retrained. The shop improves the agent through the FAQ, the instructions and the insights.`,
      `No memory of sizes or colours per customer, no birthday or loyalty offer (no data source; later phase).`,
      `The merchant never chooses the AI model: the platform routes it (module 17).`,
    ],
    fixed: [`The agent screen explains pages and categories (rows 60 / 61 / 69).`],
    hand: [`The hint under « Proposer des produits complémentaires » still says « max 1 suggestion par conversation »: the platform allows 3. Corrected and online since 22/12 11:45: the hint now reads « au plus 3 suggestions par commande, par jour ou par conversation, selon Paramètres › Options ».`],
  },
  {
    ref: `CDC §7.1 · §7.5 · §2.3`, name: `Tableau de bord, rapports et indicateurs`, min: 60,
    menu: `« Accueil » · « ANALYSE » › « Statistiques » (Vue d'ensemble, Commandes, Livraison, Produits, Conversations & IA, Canaux & agents, Crédits) · « Rapports »`,
    cdc: [
      `Dashboard: revenue and its evolution, orders by status, messages and AI resolution rate, top products, alerts, sales by wilaya, payments by mode, AI performance.`,
      `Reports: sales, products, customers, AI performance, payments, deliveries — PDF and Excel, daily / weekly / monthly.`,
      `Indicators: first reply time, AI resolution rate, conversion rate, average basket, abandon rate, satisfaction, availability.`,
    ],
    what: `The figures of the shop. Revenue = counter sales + DELIVERED orders, on the delivery date, in Algiers time. Each figure on the home page, in the statistics and in the reports must equal what orders, sales and cash say.`,
    test: [
      `Take a shop with a few known orders and calculate by hand: revenue, orders to confirm, average basket, cash collected. Compare with « Accueil » and « Vue d'ensemble ».`,
      `Periods: today, 7 days, 30 days, custom; comparison with the previous period. An order delivered just after midnight falls on the right day.`,
      `« Commandes »: funnel, confirmation rate, cancel and return rates with their reasons, cash-on-delivery collection, abandon rate, sales by wilaya (map).`,
      `« Conversations & IA »: first reply time, share of conversations resolved without a human, handoffs. « Canaux & agents »: orders and conversion per page and per agent.`,
      `« Livraison »: delivered / failed / returned per courier, average days.`,
      `« Produits »: best sellers, products that do not sell.`,
      `Each row of a table opens the list filtered on it.`,
      `« Rapports »: open sales, products, clients, purchases, cash; filter by period, product, client, supplier — the filter names what is chosen, also after a reload. Export Excel and PDF equal the screen.`,
      `Home page: « À traiter » (conversations waiting, failed parcels, low stock, page to reconnect) — each tile opens the right list.`,
    ],
    diff: [
      `No satisfaction survey (NPS). The 1–5 rating asked after delivery is shown on the order.`,
      `Uptime is not a merchant figure: the public status page shows the platform's state.`,
      `Payments by mode sit in the Commandes tab and in the reports, not on the home page.`,
    ],
    fixed: [`Delivery rate above 100 % for a shop that delivers itself. The Client filter of reports. Supplier and client pickers that stopped at 100 / 25 without saying so.`],
    hand: [`Check the tabs Conversations & IA, Canaux & agents and Crédits against figures counted by hand: the automatic test did not.`],
  },
  {
    ref: `CDC §7.3 · §9.1.1`, name: `Gestion du catalogue (et stock)`, min: 75,
    menu: `« STOCK » › « Produits », « Services », « Catégories », « Tableau de bord stock », « Mouvements », « Inventaires » · import / export produits · Paramètres › Options`,
    cdc: [
      `Product sheet: reference, name, description, category, price, crossed-out price, 1–10 photos, variants (sizes, colours) with stock, stock, weight, active or not, keywords.`,
      `Stock: quantity available, movements, alerts under a threshold and at zero. Import in bulk.`,
    ],
    what: `The catalogue the AI sells from. A product has a price, photos, a category, variants each with its own stock, and « Accepter les commandes en rupture de stock ». A service is a product without stock or delivery. Each new product waits for « validation Djaber » by the platform; meanwhile the AI does not offer it. Stock: a « Nouvelle » order RESERVES its units, « Confirmée » takes them out, a cancel gives them back.`,
    test: [
      `Create a simple product, a product with variants, a service. Every field of the CDC sheet saves and shows again: reference (SKU), name, description, category, price, crossed-out price, photos, variants, stock, weight, active, keywords.`,
      `Validation: a clean product is approved; one with a forbidden word is refused with a readable reason on the list, the product page and the notification. Correct and resubmit; contest a refusal.`,
      `Change name, price, description, photo and stock of a VALIDATED product: it stays validated unless the change is one the rules send back to review (price ± 50 %, title, photos, category).`,
      `Archive, restore, duplicate, delete; bulk actions on several products.`,
      `Categories: create, rename, move a product, delete a category that still has products (refused or products moved — the screen says which).`,
      `Import products from the Excel model, export, import the export again: nothing lost, nothing doubled; « N produits et M variantes importés ».`,
      `Stock, one product through: order new (reserved), confirmed (out), cancelled (back), returned with and without restocking — total, reserved, available and the movement line each time.`,
      `Manual « Entrée » and « Sortie » with a reason and a note. A « Sortie » on units reserved by open orders: the dialog gives the figures (« N unités réservées …, M libres sur S ») and saves only with « Forcer (prendre des unités réservées) ».`,
      `Paramètres › Options › « Sortie de stock sur des unités réservées »: « Refuser » → refused even forced; « Accepter sans avertissement » → saved with no question.`,
      `Variants: an order on size M does not touch size L. Two orders on the last units: the second is refused with the figures.`,
      `Threshold: go under it → alert on the stock dashboard and a notification; back above → the alert leaves.`,
      `« Inventaires »: count a product differently from the system, validate: one adjustment movement; a note is required above 10 % of difference.`,
      `Options › « Produits en rupture dans la liste de l'agent »: « Ne pas les lister » (default) and « Les lister avec la mention en rupture » — then ask the AI for the list.`,
    ],
    diff: [
      `Photos have no minimum size of 800 × 800.`,
      `Product validation by the platform (moderation) is added: the CDC did not ask for it.`,
      `Simple and advanced stock mode: the simple mode hides costs, suppliers, purchases, sales, cash and reports.`,
    ],
    fixed: [
      `Row 95: an exit on reserved units is no longer accepted in silence (default: warning and « Forcer »).`,
      `Row 71: a validated product keeps its validation after an ordinary edit. An appeal that is maintained offers « Modifier et resoumettre ». A refusal for a forbidden category has its own sentence.`,
    ],
    hand: [
      `On the live platform, read the setting « Valider manuellement tous les produits » (super admin): when it is on, every product waits for a moderator.`,
      `To look at and report: on a laptop screen (under 1536 px), are the columns IA and VALIDATION DJABER of the product list visible? Does the notification of a refused product give the reason?`,
    ],
  },
  {
    ref: `CDC §7.4 · UC06`, name: `Gestion des conversations et escalade`, min: 45,
    menu: `« Boîte de réception » · « File d'attente » · Paramètres › « Réponses rapides »`,
    cdc: [
      `List with unread marker; filters waiting / escalated / resolved; full thread; manual reply; quick-reply templates; transfer to another operator; resolved / not resolved; internal notes.`,
      `Escalation: the system detects the need, tells the customer, notifies the operator; the operator answers from the admin interface.`,
    ],
    what: `Where the team reads and answers. A conversation belongs to the AI until the AI hands it over or a member answers; then a human has it and can give it back to the AI. « File d'attente » lists what waits for a human, with the reason.`,
    test: [
      `A new message appears without reloading; the unread counters in the menu follow.`,
      `Filters (page, status, unread, assigned to me) and search; they stay in the address after a reload.`,
      `Answer by hand with text, a photo and a quick reply: it arrives in Messenger / Instagram; the thread shows the member's name, not « IA ».`,
      `Answering by hand pauses the AI on that conversation; « Reprendre » gives it back and the AI answers again.`,
      `Escalation: provoke a handoff (complaint). The customer gets the handoff message, the conversation is in « File d'attente » with its reason, the team gets a notification. Handle it: it leaves the list.`,
      `Assign the conversation to another member; that member sees it under « assigned to me ».`,
      `Mark resolved, reopen, archive. Add an internal note: the customer never receives it.`,
      `Create an order from the conversation: the order shows the page, the conversation shows the order.`,
      `24-hour window: after 24 h without a customer message, the screen says what is still allowed and what is not.`,
      `Block a customer, report a conversation to Djaber: the customer is told nothing; the report reaches the super admin (module 16) and is listed under Paramètres › Sécurité.`,
      `As an operator: the inbox works, the money screens do not open.`,
    ],
    diff: [`Outside the 24-hour window a human reply is possible on Facebook only when Meta's « Human Agent » permission is granted; on Instagram it is not possible. The screen says so.`],
    fixed: [`The reports a shop sent are listed in Paramètres › Sécurité with their state.`],
    hand: [
      `What the customer really sees on a phone: order of text and cards, the price line of a card in an Arabic conversation (PV-01 R6, point 33 — only a real phone shows it).`,
      `To look at and report: an order created BY HAND from a conversation — does the thread say « créée par l'IA »?`,
    ],
  },
  {
    ref: `CDC §8`, name: `API et intégrations`, min: 40,
    menu: `Paramètres › « Intégrations » : clés API, webhooks, Google Sheets · documentation /api/docs`,
    cdc: [
      `REST API: products, orders, customers, stock, conversations, delivery, payments, analytics, webhooks, settings. API key or token.`,
      `Outgoing webhooks: order created, status changed, paid, shipped, delivered; stock low, stock out; new customer; payment failed; conversation escalated.`,
      `Interactive documentation (Swagger), Postman collection. Google Sheets export. ERP, WooCommerce, PrestaShop, Zapier connectors.`,
    ],
    what: `For the shop's own tools. An API key carries scopes (what it may read or write). A webhook sends the shop's server a signed message when something happens. Google Sheets receives each order as a row.`,
    test: [
      `Create an API key with « commandes : lecture »: the full key is shown once, then only its beginning. Call the orders list with it: answer. Call « create order » with it: refused (scope).`,
      `Revoke the key: the next call is refused.`,
      `Create a webhook on « order.created » and « order.status_changed » towards a test address (webhook.site): create and confirm an order — two deliveries arrive, signed, with the order inside.`,
      `Point the webhook at an address that fails: the delivery log shows the failures and the retries; « Rejouer » sends one again.`,
      `Open /api/docs: the documentation lists the endpoints; download the Postman collection.`,
      `Google Sheets: connect a sheet, create an order: a row appears; change its status: the row follows.`,
      `The limits of the plan: number of keys and webhooks; the refusal says the limit.`,
      `A key of shop A can read nothing of shop B.`,
    ],
    diff: [
      `No ERP, WooCommerce, PrestaShop or Zapier connector, no OAuth for partners, no sandbox: the public API, the webhooks and the documentation are the integration means.`,
      `Google Sheets is one way (Djaber → sheet).`,
      `Billing, account and admin routes are never open to an API key.`,
    ],
    fixed: [`A stock exit through the API on units reserved by orders is refused unless « force » is sent (same rule as the screen).`],
    hand: [`Google Sheets needs the real Google account connection.`],
  },
  {
    ref: `CDC §4 · §11`, name: `Acteurs, rôles et sécurité`, min: 45,
    menu: `Inscription, connexion · Paramètres › « Profil », « Sécurité », « Membres », « Zone de danger »`,
    cdc: [
      `Actors: customer, main admin (shop manager), operator (level-1 support), super admin.`,
      `Access by role; two-step login (required for admins); passwords hashed; sessions that expire.`,
      `Every admin action logged (who, when, what); logs kept 2 years and exportable.`,
    ],
    what: `A shop has one owner, who invites admins and operators. Each role sees fewer menus and fewer buttons than the one above; a greyed button says why. The platform team has its own roles (modules 14–17).`,
    test: [
      `Sign up a new shop, confirm the e-mail, finish the first steps, log out and in again.`,
      `Wrong password several times, forgotten password, change of password. A wrong password and an unknown e-mail give the same message.`,
      `Switch two-step login on (authenticator app), log in with it, use a recovery code, switch it off.`,
      `Invite one admin and one operator. As each: which menus are missing, which buttons are greyed, and each greyed button says why.`,
      `Type the address of a page the role may not open: « Accès refusé », nothing shown. Type the address of an order of ANOTHER shop: « introuvable ».`,
      `As admin: « Plan & facturation » can be read but every buy button is greyed. As operator: no entry at all.`,
      `Remove a member: that member is logged out and cannot enter. Transfer the ownership to an admin (password asked).`,
      `Paramètres › Sécurité: the list of sessions and devices; close one.`,
      `Delete the account from « Zone de danger »: 30 days of grace, cancelled by logging in again.`,
      `Leave the session idle until it expires: the next click asks to log in again and what was typed in a form is not lost.`,
    ],
    diff: [
      `Two-step login is required for every platform account and optional for merchants.`,
      `The audit log of all shops is read by the super admin (module 14). A shop sees the history of its own orders, products and members.`,
    ],
    fixed: [`The number of devices per account is a platform setting, and the refusal gives the figure.`],
    hand: [`The sign-up and password paths were not part of the automatic test: full pass by hand.`],
  },
  {
    ref: `CDC §12`, name: `Notifications et alertes`, min: 30,
    menu: `« Notifications » · Paramètres › « Notifications » · e-mails · application mobile (push)`,
    cdc: [
      `To the customer, on Messenger: order confirmed, payment received, shipped with tracking, out for delivery, delivered with a request for a review, abandoned basket.`,
      `To the admin: new order, payment failed, low stock, out of stock, conversation escalated, system error — dashboard, e-mail, push, SMS.`,
    ],
    what: `What the platform tells the customer in the conversation and tells the team in the app, by e-mail and on the phone. Each notification opens the right screen.`,
    test: [
      `Customer side, one order from start to end: confirmation with the number; « en route » with the tracking link; out for delivery; delivered + review question; a failed delivery. Read each text in French and in Arabic.`,
      `Team side: trigger a new AI order, a payment received, a failed payment, a low stock, an out of stock, a handoff, a refused product. Each notification has a clear text, the amount written « 12 500 DA », and a link that opens the right screen.`,
      `The same events by e-mail (for the types that have one).`,
      `Paramètres › Notifications: switch one type off for e-mail: it no longer arrives by e-mail, still in the app.`,
      `Mark as read, mark all as read; the bell counter follows. The family chips filter the list.`,
      `An announcement published by the super admin (module 17) reaches the shop.`,
      `Credits at 80 % and at 100 %, plan about to expire: banner and notification.`,
    ],
    diff: [
      `No SMS (no provider). Channels: in the app, e-mail, push on the mobile app.`,
      `No « abandoned basket after 24 h » message: Meta forbids it. Reminders at 1 h and 23 h inside the window.`,
      `System errors and unreachable services alert the platform team (module 17), not the merchant.`,
    ],
    fixed: [`The delay sentence for a product sold beyond its stock is no longer sent unless the shop asks for it (Paramètres › Options › « Phrase de délai … », row 45).`],
    hand: [`Push notifications need the mobile app on a phone.`],
  },
  {
    ref: `CDC §4.1 « Super Admin » · §11.2 · §11.3`, name: `Super admin A — espaces, utilisateurs, équipe, audit`, min: 60, admin: true,
    menu: `Admin › « Vue d'ensemble », « Espaces de travail », « Utilisateurs », « Équipe plateforme », « Journal d'audit »`,
    cdc: [
      `Super admin: technical administrator — advanced configuration, keys, integrations; every permission; two-step login required.`,
      `Every administrative action logged and exportable.`,
    ],
    what: `The Djaber team's own back office. This part is about the shops and the people: every workspace and user of the platform, what the team may do to them, who in the team may do it, and the trace of each action.`,
    test: [
      `« Vue d'ensemble »: users, workspaces, revenue, messages, credits, AI cost, alerts, top workspaces, trials about to end. Create a shop and an order, reload: the counters moved by exactly that.`,
      `« Espaces de travail »: search and filters (plan, status, activity); open a shop: members, subscription, credits, pages, agents, its audit.`,
      `Suspend a shop with a reason: the owner gets the notification and the banner, the AI stops. Reactivate: everything is back.`,
      `« Ajouter des crédits » with a reason: the shop's balance and ledger show the grant.`,
      `« Prolonger l'essai », « Changer le plan » (now / at renewal): the shop's « Plan & facturation » follows.`,
      `« Créer un espace pour un client » with the owner's e-mail: the invitation e-mail leaves; the shop exists.`,
      `« Libérer la page »: a page connected to a shop becomes free to connect elsewhere.`,
      `« Programmer la suppression » then cancel it.`,
      `« Agir en tant que » (reason required): a red banner « lecture seule », 30 minutes; try to save something: refused. Leave the session.`,
      `Read-only viewers of a shop's conversations and products: names and phone numbers are masked; « unmask » asks a reason and is logged.`,
      `« Utilisateurs »: open a user (workspaces, sessions, devices, two-step state). Resend the verification, reset the password, disable two-step, close the sessions, block and unblock — each asks a reason. Deleting a user who owns a shop is refused with the reason.`,
      `« Équipe plateforme »: invite a member with each role (support, modération, finance, lecture). Log in as each: every menu is visible, the write buttons of other areas are absent. Change a role (two-step code asked); a super admin cannot demote themself.`,
      `Account-deletion requests and customers' data-deletion requests: lists, filters, « Nouvelle demande », process one.`,
      `« Journal d'audit »: every action above is there with who, when, the reason and the before / after. Filters by action, person, shop, date; export.`,
      `A merchant account can open none of these pages.`,
    ],
    diff: [
      `Impersonation is read only, never with write access.`,
      `Five platform roles instead of one « Super Admin ».`,
    ],
    fixed: [`What the owner is told when the team changes the plan or the credits of a shop (texts of 13/12 and 21/12).`],
    hand: [
      `Never tested by hand so far (Houssem's list of 22/12) — start here: the whole « Équipe plateforme » page; in « Utilisateurs »: filters, user detail, resend verification, reset password, disable two-step; in « Espaces de travail »: trust level, « Libérer la page », the tabs of the shop sheet; the audit export.`,
      `Open points of Houssem's list on these screens (being checked and corrected now): overview — trials listed without the total, the MRR card counts trials, « +49 » not explained; shop pickers show the technical name; audit — search does not look in the shop name, sort by « Quand » does nothing.`,
      `A full automatic test of these screens (45 cases) is being run; corrections follow in the next upload.`,
    ],
  },
  {
    ref: `Beyond the CDC (SaaS) · CDC §11.2`, name: `Super admin B — plans, abonnements, crédits`, min: 45, admin: true,
    menu: `Admin › « Plans », « Abonnements & factures », « Crédits & promos »`,
    cdc: [`Not in the CDC, which describes one shop. Needed because the platform serves many shops that pay a plan.`],
    what: `What the shops pay Djaber. A plan sets a price and limits (pages, agents, products, members, conversations, credits per month). A subscription ties a shop to a plan; invoices follow. Credits pay the AI's answers; packs add credits; promo codes give a discount.`,
    test: [
      `« Plans »: create a plan with descriptions in three languages; « Dupliquer » an existing one; edit a price or a limit: the screen shows how many shops are concerned before saving, and a new version is kept.`,
      `Lower a limit under what a shop already uses: the shop keeps its data, cannot add more, and reads why.`,
      `Delete a plan that has shops: refused, « migrer puis archiver » is offered. Archive a plan: no longer offered to new shops.`,
      `The public pricing page and the shop's « Plan & facturation » show the new plan and price.`,
      `« Abonnements & factures »: create a subscription for a shop by hand; a second one for the same shop is refused. Change it, cancel at the end of the period, cancel now.`,
      `« + Paiement manuel » on an unpaid invoice: full amount → invoice paid, shop reactivated; partial → warning, still due; more than due → refused. The proof file is kept. The same payment sent twice is recorded once.`,
      `Unpaid path: reminder 7 days before, unpaid on the day, reminder at day + 3, then free limits. The column shows the stage; « renvoyer la relance » works.`,
      `Filters by status and stage; export of invoices.`,
      `« Crédits & promos »: create a pack, edit its price, delete one never bought (accepted) and one already bought (refused with the count).`,
      `Create a promo code (percentage, fixed amount, limit of uses, end date, plan concerned). Use it as a shop; use it past its limit, after its end date, on another plan: refused with the reason. Deactivate it. Read its uses.`,
      `As the « finance » role: all this is allowed. As « support »: read only.`,
    ],
    diff: [`Store prices of the mobile app's packs are managed in the stores, shown read only here.`],
    fixed: [`Plan « Dupliquer », the three-language descriptions, the texts owners receive on a change (13/12, 21/12).`],
    hand: [
      `Changed on 14/12 and never retested by hand (Houssem's list of 22/12): cancel at period end tells the owner; cancel now closes the credits; « Migrer les abonnés » gives the new plan's credits; the price-change notice carries the date and the price; « Voir les factures » shows that shop only; the filter Plan › Free.`,
      `Open points being checked: the manual payment window shows technical codes; the discount on the renewal invoice (not testable before the renewal of about 02/01).`,
      `Real online payment of a plan by a shop goes through the real Chargily in test mode.`,
    ],
  },
  {
    ref: `Beyond the CDC (plateforme) · CDC §11`, name: `Super admin C — modération, signalements, support`, min: 60, admin: true,
    menu: `Admin › « Modération », « Signalements », « Support »`,
    cdc: [`Not in the CDC. Added so that the platform controls what is sold through it, handles abuse, and answers the shops.`],
    what: `Three queues. Moderation: every new or changed product is checked (automatically, then by a moderator when needed) before the AI may offer it. Reports: shops report a customer, a conversation, a product, an AI message; the team decides within 24 h. Support: the shops' tickets, answered within the delay of their plan.`,
    test: [
      `« Modération »: tabs À vérifier, Urgents, Appels, Auto-approuvés, Rejetés — the count on each tab equals the rows listed. Sort by urgency and by date; the sort stays in the address.`,
      `Open a product: its fields, the AI's flags, the history. Approve; refuse with a reason and a message; « demander des modifications ». The merchant sees each decision on the product, in the list and in the notification.`,
      `Appeal: the merchant contests; a SECOND moderator decides (the first cannot); maintained or overturned; the merchant reads the decision.`,
      `Select several products: approve, refuse, assign in bulk; the result is given row by row.`,
      `Rules: add a forbidden word, a protected brand, a sensitive category: a new product that matches is caught. Remove the rule.`,
      `Trust level of a shop (new, standard, trusted, watch) with a reason: a trusted shop's clean product is approved without a moderator.`,
      `« Signalements »: tabs and filters (type, severity, status); open a report: the extract is masked; assign; decide (dismiss, warn, suspend …) with a note; the shop that reported is told the outcome.`,
      `Blocked words of the platform: add one; a message or product containing it is caught. Platform blacklist: add a customer; a shop cannot unblock it.`,
      `« Signaler à Meta »: the screen tells what to do by hand.`,
      `« Support »: a merchant opens a ticket with a photo (Aide › contact). It appears with its plan and its delay; « delay passed » filter.`,
      `Answer with text and a canned reply; add an internal note (the merchant never sees it); assign; « attente client »; resolve; the merchant reopens. The merchant gets the e-mail and the notification and reads the answer in « Mes demandes ».`,
      `From a ticket: open the shop, « Agir en tant que (lecture seule) », link an incident, escalate.`,
      `As « modération »: moderation and reports allowed, support read only. As « support »: the reverse.`,
    ],
    diff: [],
    fixed: [
      `The « Rejetés » tab counts and lists the same rows. The queue can be sorted by date (newest / oldest). The automatic check is no longer called « IA ». The refused products are visible to the super admin (Lella's « Super Admin 2 », confirmed OK by Houssem 20/12).`,
      `The decision on a report is written in plain words to the shop, in three languages.`,
    ],
    hand: [
      `Never tested by hand so far (Houssem's list of 22/12): moderation tabs Urgents, Appels, Auto-approuvés, Agents IA; bulk actions; assign; « demander des modifications »; blocked words, blacklist, automatic rules, monthly export; support: canned replies page, assign, escalate, link an incident, filters.`,
      `Open points being checked: a forbidden word typed with spaces between its letters passes; the eye icon of a report row; two decisions greyed with the reason only on hover; canned replies always inserted in French; the reason of a refusal not shown in the « Rejetés » list.`,
      `No address of Meta's reporting tool exists in the platform: the text explains the manual step without a link (to give if you have one).`,
    ],
  },
  {
    ref: `CDC §4.1 « configuration avancée, API keys, intégrations » · §13 · §14`, name: `Super admin D — IA, préréglages, contenu, paramètres, santé`, min: 60, admin: true,
    menu: `Admin › « Fournisseurs IA », « Préréglages d'agents », « Contenu (CMS) », « Paramètres plateforme », « Tâches & santé »`,
    cdc: [
      `Super admin: advanced configuration, API keys, integrations.`,
      `Monitoring: logs, alerts, health of the system; 99.5 % availability.`,
    ],
    what: `The machine room. Which AI provider and model answer the customers and what they cost; the ready-made agents offered to shops; the texts of the public site and the announcements; the platform's own settings; and the state of the background jobs.`,
    test: [
      `« Fournisseurs IA »: enter a key, « Tester »: the result says accepted, refused, unreachable or no key — in words. Switch a provider off.`,
      `Models: add one with its price; switch one off (it stays listed, marked off); delete one used by a route: refused with the count.`,
      `Routes per use (text, images, voice): main and fallback model. Break the main one (wrong key): the customer still gets an answer from the fallback and the screen shows the switch.`,
      `Price calculator: change a model's price, simulate: the cost per message and the credits follow; saving makes a version.`,
      `« Préréglages d'agents »: create a preset, write it in three languages, test it, publish. The shop's agent assistant offers it; an agent built on the old version is told an update exists.`,
      `« Contenu (CMS) »: create a page, write French, Arabic, English, preview with the link, publish, schedule, unpublish. The public page shows it, in Arabic right to left.`,
      `An announcement: publish it; the shops receive it in the app (and by the channels chosen).`,
      `A legal document, major version: at the next login the user must accept it again; the acceptance figures move.`,
      `« Paramètres plateforme »: change a setting with a reason: the history line shows who, when, the old and new value.`,
      `App versions: raise the minimum version (two-step code asked, the number of phones concerned is shown).`,
      `Maintenance mode on: the shops see the banner and can only read; off: back to normal. Incident banner text shown and removed.`,
      `Feature flags: switch one on for one shop; that shop has it, another does not.`,
      `« Tâches & santé »: tiles and the table of queues (ok, warning, incident, paused). Pause a queue, resume it. Open a failed job: its content and the reason in plain words; « Rejouer »: done once.`,
      `Open an incident, add an update, resolve it: the public status page follows.`,
    ],
    diff: [`The shop never chooses its model: the platform's routes decide.`],
    fixed: [
      `Key test and fallback texts in plain words; a model switched off stays listed; a model's price saves (10/12, 21/12).`,
      `A failed job shows a readable reason; « Rejouer » on many jobs says how many were replayed and how many remain.`,
    ],
    hand: [
      `PARTLY fixed: a request too large for a provider (Groq « 413 ») now falls back, but needs the real limit typed in the model's « Contexte (tokens) ».`,
      `Never tested by hand so far (Houssem's list of 22/12): saving a platform setting, feature flags, maintenance, incident banner, provider test buttons; queues pause / resume / replay; incidents; applying a new preset version on an active agent; CMS scheduling, translation and versions.`,
      `Open points being checked: text fields of the settings accept very long values; app versions like « abc » show no error; « Meta webhook invalid signatures » rising; two test incidents of 01/12 perhaps still open.`,
      `Everything here on the live platform is REAL: do not leave maintenance on, a queue paused or a provider off. A forced failover and « Enregistrer une version de tarification » act on every shop: decide before testing.`,
    ],
  },
  {
    ref: `Beyond the CDC · Phase 2`, name: `Hors CDC, côté boutique : plan et crédits, GDS avancé, options, application mobile, site public`, min: 60,
    menu: `Paramètres › « Plan & facturation », « Crédits », « Options », « Mode stock » · « STOCK » › « Fournisseurs », « Achats », « Ventes », « Caisse » · site public · application mobile`,
    cdc: [`Delivered beyond the CDC: the shop's own subscription, the stock back office of V1 (suppliers, purchases, counter sales, cash), the shop options of 22/12, the Flutter mobile app (Phase 2), the public site in three languages.`],
    what: `What a shop needs around selling: pay its plan and credits, buy stock and sell at the counter, choose its own behaviour on eight points, work from a phone, and what a visitor sees before signing up.`,
    test: [
      `« Plan & facturation »: buy a plan in TEST mode, see the invoice, change up and down, cancel. Reach each limit (products, members, agents, pages): the refusal says the limit and where to upgrade.`,
      `« Crédits »: buy a pack; credits go down with the AI's answers; at 0 the AI stops and says why.`,
      `« Mode stock »: switch from simple to advanced and back: the advanced menus appear and disappear, no data lost.`,
      `Supplier → purchase of 10 units at a cost → receive: stock + 10, a movement, the cost price follows. Pay it in part, then in full.`,
      `Counter sale of 2 units: stock − 2, cash + amount, counted in the day's revenue. Cancel it: both come back.`,
      `« Caisse »: add an expense and a manual entry; balance = entries − exits; « Clôturer la journée » with a counted amount: the difference is recorded and the day is locked.`,
      `Paramètres › « Options »: 8 options in three sections, each on its default marked « Par défaut ». « Enregistrer » is greyed until a choice changes. Change two, save, reload: kept. Another shop is not affected.`,
      `Same page in Arabic and English: every text translated, right to left in Arabic, nothing cut on a phone.`,
      `Public site in three languages: home, pricing, features, help centre, legal pages; sign-up link; no French left in Arabic.`,
      `Arabic interface on five main screens: layout mirrored; amounts, phones and references still read left to right.`,
      `Mobile app: log in, inbox, orders, a product, a notification that opens the right screen.`,
      `An address that does not exist shows « introuvable »; a lost connection shows the offline message.`,
    ],
    diff: [],
    fixed: [`The options page is new (22/12): every check on it is a first test by hand.`],
    hand: [`The mobile app was not checked in this round. Arabic texts were not reviewed by a native reader.`],
  },
  {
    ref: `CDC §13`, name: `Performance et disponibilité`, min: 20,
    menu: `Whole platform · page publique de statut`,
    cdc: [
      `Reply to the customer in under 30 seconds on average; pages that load fast; 99.5 % availability; growth without slowdown.`,
    ],
    what: `Not a screen but a feeling to measure: how long the customer waits, how long a page takes, and whether the platform says so when something is down.`,
    test: [
      `Time 10 AI answers on the real Messenger (from « sent » to « answer received »). Write each time and the average. The CDC asks under 30 s on average.`,
      `Same on a shop with a long catalogue (more than 60 products).`,
      `Open the orders list, the products list and the inbox of a shop with a lot of data: each is usable within about 2 seconds.`,
      `Two people work in the same shop at the same time on the same order: the second save is told the order changed and may reload or overwrite — nothing is lost in silence.`,
      `The public status page shows the state of the platform; an incident opened by the super admin appears on it.`,
      `During an update of the platform (about one minute): the page says it cannot reach the server and recovers alone.`,
    ],
    diff: [`PV-01 D2 speaks of « under 3 s »: the answer time also depends on the AI provider, on Facebook and on the configured delay. Last measure 14/12: 5.2–7.8 s, 6.4 s on average. The commitment is for the direction to state.`],
    fixed: [],
    hand: [`Only real conditions count here.`],
  },
];

// One-page map: each part of the CDC, where it is tested, and its state in the platform.
const map = [
  [`§2.3 Indicateurs (KPIs)`, `8`, `Built`, `NPS survey replaced by a 1–5 rating after delivery`],
  [`§4 Acteurs et rôles`, `12, 14`, `Built`, `Owner / Admin / Operator; 5 platform roles`],
  [`§5 UC01 Information produit`, `1, 2`, `Built`, ``],
  [`§5 UC02 Commande complète`, `3`, `Built`, `Payment is optional, not a step`],
  [`§5 UC03 Paiement électronique`, `5`, `Built`, `Through Chargily (CIB + Edahabia)`],
  [`§5 UC04 Envoi au livreur`, `4`, `Built`, `Manual by default, automatic as a setting`],
  [`§5 UC05 Suivi de commande`, `4`, `Built`, ``],
  [`§5 UC06 Escalade vers humain`, `10`, `Built`, ``],
  [`§6.1 Réception et analyse IA`, `1`, `Built`, `+ Instagram; no sentiment / confidence figure on screen`],
  [`§6.2 Reconnaissance d'images`, `2`, `Built`, `One multimodal model instead of OCR + vision services`],
  [`§6.3 Gestion des commandes`, `3`, `Built`, `Platform's own statuses; 69 wilayas`],
  [`§6.4 Intégration livraison`, `4`, `Built`, `ZR Express, EcoTrack, Yalidine / Guepex, own delivery`],
  [`§6.5 Paiements électroniques`, `5`, `Built`, `Refunds recorded by hand; no fraud scoring`],
  [`§6.6 Cross-sell / Up-sell`, `6`, `Built in part`, `Rules, up-sell, pack: yes. History / best-seller suggestions and A/B testing: no`],
  [`§6.7 IA training & personnalisation`, `7`, `Built in part`, `FAQ, insights, versions: yes. Preference memory, birthday offers: no`],
  [`§7.1 Dashboard`, `8`, `Built`, ``],
  [`§7.2 Gestion des commandes (écrans)`, `3`, `Built`, ``],
  [`§7.3 Gestion du catalogue`, `9`, `Built`, `+ product validation by the platform`],
  [`§7.4 Gestion des conversations`, `10`, `Built`, ``],
  [`§7.5 Rapports et statistiques`, `8`, `Built`, ``],
  [`§8 API et intégrations`, `11`, `Built in part`, `API, webhooks, Swagger, Postman, Google Sheets: yes. ERP / WooCommerce / PrestaShop / Zapier / OAuth / sandbox: no`],
  [`§11 Sécurité et conformité`, `12, 14`, `Built`, `Two-step login required for platform accounts, optional for merchants`],
  [`§12 Notifications et alertes`, `13`, `Built in part`, `App, e-mail, push: yes. SMS: no. 24 h basket reminder: no (Meta rule)`],
  [`§13 Exigences non fonctionnelles`, `19`, `To measure`, `Reply time is the open point`],
  [`Super Admin (§4.1, §11.2)`, `14–17`, `Built, larger`, `16 screens; under automatic test now`],
  [`Hors CDC / Phase 2`, `18`, `Built`, `Instagram, mobile app, Google Sheets, voice notes, GDS, plans and credits, shop options`],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hm = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
const total = modules.reduce((n, m) => n + m.min, 0);
const checks = modules.reduce((n, m) => n + m.test.length, 0);
const box = (cls, title, list) => (list.length ? `<h3>${title}</h3><div class="${cls}"><ul>${list.map((k) => `<li>${esc(k)}</li>`).join('')}</ul></div>` : '');

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber — test plan by CDC module</title><style>
@page { size: A4; margin: 15mm 14mm 15mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 9.4pt; line-height: 1.36; color: #1a1d21; margin: 0; }
h1 { font-size: 22pt; margin: 0 0 2mm; letter-spacing: -0.2pt; }
h2 { font-size: 14pt; margin: 0 0 1.5mm; color: #0b3d91; }
h3 { font-size: 8.6pt; text-transform: uppercase; letter-spacing: 0.6pt; color: #5b6470; margin: 3mm 0 1mm; }
p { margin: 0 0 2mm; }
.sub { color: #5b6470; font-size: 10.5pt; margin-bottom: 5mm; }
.module { break-before: page; }
.head { border-bottom: 2px solid #0b3d91; padding-bottom: 2mm; margin-bottom: 3mm; display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; }
.admin .head { border-bottom-color: #8a2be2; } .admin h2 { color: #5b21b6; }
.num { font-size: 9pt; color: #5b6470; text-transform: uppercase; letter-spacing: 0.8pt; }
.tag { font-size: 8.6pt; white-space: nowrap; padding: 1mm 2.4mm; border-radius: 3mm; background: #e8eefb; color: #0b3d91; font-weight: 600; }
.menu { font-size: 9.2pt; color: #3c4450; background: #f4f6f9; padding: 1.8mm 2.6mm; border-radius: 1.5mm; margin-bottom: 2.5mm; }
table { border-collapse: collapse; width: 100%; }
td, th { border: 1px solid #cfd5dd; padding: 1.15mm 1.8mm; vertical-align: top; text-align: left; }
th { background: #f0f3f7; font-size: 8.8pt; }
.checks td:first-child { width: 9mm; text-align: center; color: #5b6470; }
.checks td:nth-child(3) { width: 14mm; }
.checks td:nth-child(4) { width: 38mm; }
.checks tr, .map tr { break-inside: avoid; }
ul { margin: 0; padding-left: 4.5mm; }
li { margin-bottom: 0.8mm; }
.cdc { background: #eef3fb; border: 1px solid #c9d6ee; border-radius: 1.5mm; padding: 2mm 2.6mm; break-inside: avoid; }
.diff { background: #f4f4f5; border: 1px solid #d6d6da; border-radius: 1.5mm; padding: 2mm 2.6mm; break-inside: avoid; }
.fixed { background: #eaf6ee; border: 1px solid #b9dcc4; border-radius: 1.5mm; padding: 2mm 2.6mm; break-inside: avoid; }
.hand { background: #fff7e6; border: 1px solid #f0d9a8; border-radius: 1.5mm; padding: 2mm 2.6mm; break-inside: avoid; }
.rules li { margin-bottom: 1.2mm; }
.plan td:nth-child(1) { width: 8mm; text-align: center; }
.plan td:nth-child(2) { width: 46mm; font-size: 8.8pt; color: #3c4450; }
.plan td:nth-child(4), .plan td:nth-child(5) { width: 16mm; text-align: center; white-space: nowrap; }
.plan td:nth-child(6) { width: 20mm; }
.map td:nth-child(2) { width: 16mm; text-align: center; } .map td:nth-child(3) { width: 24mm; white-space: nowrap; font-weight: 600; }
.map td:nth-child(4) { font-size: 8.8pt; color: #3c4450; }
.bug { font-family: Consolas, monospace; font-size: 9pt; background: #f4f6f9; padding: 2.5mm 3mm; border-radius: 1.5mm; white-space: pre-wrap; }
.sign { margin-top: 3mm; font-size: 9pt; color: #3c4450; }
</style></head><body>

<h1>Djaber — test plan by CDC module</h1>
<div class="sub">Follows the cahier des charges CDC-2025-CHATBOT-PREMIUM-V2, module by module, super admin included · version online of 22/12/2026 (7dec4f46) · ${modules.length} modules · ${checks} checks · about ${hm(total)}</div>

<h3>How to read this plan</h3>
<p>One module of the CDC = one chapter, to go through in order. Each chapter has:</p>
<ul>
<li><b>What the CDC asks</b> — the requirement, in short, with its section number.</li>
<li><b>What it is in the platform</b> — the same thing in plain words, and where to find it in the menu.</li>
<li><b>What to test</b> — numbered checks. Each check says what must happen. Tick OK or KO and write what you saw.</li>
<li><b>Different from the CDC, by decision</b> — what was built another way, or left out, and decided. Not a defect: do not report it.</li>
<li><b>Corrected on 22/12 — to confirm</b> — defects of the earlier tests that the version now online corrects. Say if one is still there.</li>
<li><b>Needs the real service / open</b> — what only the real AI model, the real Messenger, a real courier or a real payment can show, and the points still open.</li>
</ul>

<h3>Rules</h3>
<ul class="rules">
<li><b>Test shops only.</b> Nothing is created, changed or deleted in the client's shops.</li>
<li><b>No real parcel by accident.</b> Keep « Envoi automatique au transporteur » off in the test shop. A send on a real courier account creates a real parcel: only when the test is about the real courier, and cancel it after.</li>
<li><b>No real payment.</b> Payment tests use the gateway's test mode only.</li>
<li><b>No message to a real customer.</b> A test page, and your own personal account as the customer.</li>
<li><b>Super admin on the live platform is real.</b> A suspension, a maintenance mode, a paused queue or a provider switched off touches every shop: undo it in the same minute.</li>
<li><b>One defect = one entry</b>, in the format below.</li>
</ul>

<h3>How to write a defect</h3>
<div class="bug">Module n° · check n° · screen · role
Steps: 1 … 2 … 3 …
Expected: …
Seen: … (the exact text on the screen, between « »)
Proof: screenshot, order or product number, time</div>

<h3>The modules</h3>
<table class="plan"><tr><th>N°</th><th>CDC</th><th>Module</th><th>Checks</th><th>Time</th><th>Result</th></tr>
${modules.map((m, i) => `<tr><td>${i + 1}</td><td>${esc(m.ref)}</td><td>${m.admin ? `<b>${esc(m.name)}</b>` : esc(m.name)}</td><td>${m.test.length}</td><td>${m.min} min</td><td></td></tr>`).join('\n')}
<tr><td></td><td></td><td><b>Total</b></td><td><b>${checks}</b></td><td><b>${hm(total)}</b></td><td></td></tr>
</table>

<section class="module">
<div class="head"><div><div class="num">Coverage</div><h2>The CDC, part by part: where it is tested and its state</h2></div></div>
<p>« Built » = present in the version online. « Built in part » = the listed items exist, the others were left out by a recorded decision (specifications, decisions D1–D69). The checks of each module say exactly what to expect.</p>
<table class="map"><tr><th>Part of the CDC</th><th>Module</th><th>State</th><th>Note</th></tr>
${map.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join('\n')}
</table>
<h3>Not in the product, by decision</h3>
<div class="diff"><ul>
<li>WhatsApp (CDC: later phase). SMS (no provider). Multi-currency (DZD only).</li>
<li>ERP and accounting connectors, WooCommerce and PrestaShop plugins, Zapier, OAuth for partners, sandbox environment.</li>
<li>NPS survey, A/B testing of recommendations, birthday and loyalty offers, memory of a customer's sizes and colours.</li>
<li>A promotional reminder outside the 24-hour conversation window (forbidden by Meta).</li>
<li>Impersonation of a shop with write access (read only exists).</li>
</ul></div>
</section>

${modules
  .map(
    (m, i) => `<section class="module${m.admin ? ' admin' : ''}">
<div class="head"><div><div class="num">Module ${i + 1} of ${modules.length} · ${esc(m.ref)}</div><h2>${esc(m.name)}</h2></div><div class="tag">${m.test.length} checks · ${m.min} min</div></div>
<div class="menu"><b>Where:</b> ${esc(m.menu)}</div>
${box('cdc', 'What the CDC asks', m.cdc)}
<h3>What it is in the platform</h3>
<p>${esc(m.what)}</p>
<h3>What to test</h3>
<table class="checks"><tr><th>N°</th><th>Check and expected result</th><th>OK / KO</th><th>What you saw</th></tr>
${m.test.map((t, j) => `<tr><td>${i + 1}.${j + 1}</td><td>${esc(t)}</td><td></td><td></td></tr>`).join('\n')}
</table>
${box('diff', 'Different from the CDC, by decision — not a defect', m.diff)}
${box('fixed', 'Corrected on 22/12 — to confirm', m.fixed)}
${box('hand', 'Needs the real service / open', m.hand)}
<div class="sign">Module ${i + 1} — tested by: ____________  date: ________  result: ☐ OK  ☐ OK with remarks  ☐ KO</div>
</section>`,
  )
  .join('\n')}
</body></html>`;

writeFileSync(resolve(OUT, 'PLAN-TEST-CDC.html'), html, 'utf8');
console.log(`${modules.length} modules · ${checks} checks · ${hm(total)}`);
