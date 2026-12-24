// Builds PV-POINTS-SOLVED.html: the points of PV-DJABER-01 and PV-DJABER-03 (same list and numbering as the document of
// 22/12/2026 « points explained »), with how each one was solved and the address where it is seen.
// Run: node docs/audit/2026-12-23-pv-points-solved/pv-points-solved.build.mjs   then the .pdf.mjs from apps/web.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SITE = 'https://djaber.vercel.app';
const L = (path, label) => `<a href="${SITE}${path}">${label ?? 'djaber.vercel.app' + path}</a>`;
const ui = (t) => `<span class="ui">« ${t} »</span>`;

const STATES = {
  online: ['ONLINE', 'Visible today on djaber.vercel.app.'],
  ready: ['AFTER UPLOAD', 'Built and tested on our side; visible on djaber.vercel.app after the next upload.'],
  answer: ['ANSWER', 'An explanation, given in this document. Nothing to change in the platform.'],
  send: ['TO SEND', 'A written document that SYMLOOP still owes the client.'],
  waiting: ['WAITING', 'Needs the client (an answer, or a check together on the real page).'],
  notbuilt: ['NOT BUILT', 'Outside the current scope by decision.'],
};

// [no, row?, point, how, where, state]
const PV01_D = [
  ['D1', 'AI moderation of products. The AI itself must refuse products that contain forbidden words.',
    `Built. The AI reads the title, the description and the category of each product that waits for a decision (French, Arabic, darija, words written in a disguised way) and gives one of three opinions: ${ui('Rien d\'interdit')}, ${ui('Doute')}, ${ui('Interdit')}, with the word or brand it found. A second switch lets it decide alone: it validates what is clean, refuses what is forbidden (the shop gets the reason and can contest) and leaves the doubtful cases to an administrator. That second switch is off until Djaber turns it on.`,
    `Back office: ${L('/fr/backoffice/moderation')} › tab ${ui('Produits à valider')} › block ${ui('Validation par l\'IA')} › switches ${ui('Faire lire les produits par l\'IA')} and ${ui('Laisser l\'IA décider seule')}.<br>Result: same list › open a product: the opinion of the AI is on its sheet.`,
    'online', 'Online since 23/12/2026. Tested with a simulated AI: the real model on darija and disguised spellings is still to be tried.'],
  ['D2', 'Slow replies with a long catalogue. She asks for pagination by category, or another solution.',
    `Built. Beyond 60 products the AI no longer reads the whole catalogue: it searches it, and the text it works with holds 40 products at most, whatever the size of the catalogue. A customer who asks for a whole category gets its first products, how many there are, and the following ones when they ask. Checked with 500 and with 5 000 products.`,
    `In the conversation. To try it: ${L('/fr/agents')} › an agent › ${ui('Playground')}, with a shop of more than 60 products, ask « what do you have in [category] ? » then « and the others ? ».`,
    'online', 'Online since 23/12/2026 (the pages by category).'],
  ['D3', 'AI performance in reports. Analytics and reports must include the overall performance of the AI.',
    `Built. A report ${ui('Performance IA')} gives ${ui('Taux de résolution IA')}, ${ui('Transferts à l\'équipe')}, ${ui('Temps de réponse IA (médian)')} and ${ui('Réponses IA')}, day by day. The statistics also show the orders created by the AI and the funnel from conversation to delivery.`,
    `${L('/fr/reports/ai_performance')}<br>${L('/fr/analytics')} (orders « dont … via IA », funnel)<br>${L('/fr/analytics/conversations')} · ${L('/fr/analytics/responses')} · ${L('/fr/analytics/agents')}`,
    'online', 'There is no single figure named « conversion »: the funnel gives it step by step.'],
  ['D4', 'Reminders to customers (1 h, then 24 h). In the specs, but its behaviour confuses her: she wants it explained.',
    `Explained, and now chosen by each shop. A customer who received the recap of the order and did not answer can be reminded 1, 2 or 3 times: 1 h after their last message, 6 h after (3 reminders only), and a last one between 22 h 30 and 23 h 30. Nothing is sent at 24 h or later: Meta closes the conversation 24 h after the customer's last message, and the page's own messages do not reopen it. The shop chooses the number in ${ui('Paramètres › Options › Relances d\'un client silencieux')}; the choice by default is ${ui('Aucune relance')}, so a shop sends reminders only after it chose. Reminders are paid: each reminder sent takes credits from the shop (the price is written under the option, and each one appears in the credit history as ${ui('RELANCE')}); without credits the reminder is not sent. No reminder if the customer wrote again, ordered, or if the AI is paused. A customer who stops before the recap gets no reminder, but keeps a line in ${ui('Commandes non finalisées')}.`,
    `The shop's choice: ${L('/fr/settings/options')}, section ${ui('Agent IA')}.<br>The reminders appear in the conversation: ${L('/fr/inbox')}.<br>The credits taken: ${L('/fr/settings/credits')}, filter ${ui('Relance client')}.<br>Price and plans (administrator): ${L('/fr/backoffice/settings')} › ${ui('Règles & limites')} › ${ui('Relances des clients silencieux')}.<br>Orders not confirmed: ${L('/fr/orders/unfinished')}, reason ${ui('Récapitulatif envoyé, pas confirmé')}.`,
    'online', 'The hours are fixed (1 h, 6 h, about 23 h); the shop chooses how many. Off for every shop until it chooses.'],
  ['D5', 'Customer review after delivery.',
    `Built. When the order is delivered the customer is asked for a note from 1 to 5, with five star buttons. If Meta's 24 h window is closed, the question is asked once, after the reply to the customer's next message (within 30 days). From 4 stars the customer is thanked; below 4 they get an apology.`,
    `The note: ${L('/fr/orders')} › open a delivered order › block ${ui('Avis du client')}.<br>The switch: ${L('/fr/agents')} › an agent › ${ui('Configuration')} › step ${ui('Comportement')} › ${ui('Demander un avis après la livraison')}.`,
    'online', 'The invitation to review Djaber itself after 4 or 5 stars is PV-03 D12.'],
  ['D6', 'Mobile app. Where it stands and which technology.',
    `Answered in the meeting: Flutter (Android and iPhone), specified, Figma ready; development after the web version, no date.`,
    `—`, 'answer', ''],
  ['D7', 'More delivery companies beyond ZR Express and Yalidine.',
    `Built. A shop connects Yalidine or Guepex, ZR Express (new platform or Procolis), EcoTrack, or uses ${ui('Livraison propre')} without any account. For EcoTrack the shop gives the address of its company, so any company that works with EcoTrack can be connected.`,
    `${L('/fr/delivery/couriers')} › ${ui('+ Ajouter un transporteur')}`,
    'online', 'The ready-made list of the EcoTrack companies is PV-03 D8.'],
  ['D8', 'Her list of delivery « packages » (solutions that group several couriers): she is still waiting for an answer.',
    `No written answer has been sent yet. What exists in the platform for it: EcoTrack, which groups many companies (PV-03 D8).`,
    `—`, 'send', 'The answer needs her list, company by company.'],
  ['D9', 'Order tracking in Messenger with the tracking number, without the public website.',
    `Built. The customer asks where the order is, or gives the tracking number: the AI answers with the status, the delivery company, the tracking number and its link, the last event and what is left to pay. If nothing is found it asks for the phone number of the order.`,
    `In the conversation: ${L('/fr/inbox')}. To try it: ${L('/fr/agents')} › an agent › ${ui('Playground')}.<br>The public page still exists: djaber.vercel.app/fr/s/[code].`,
    'online', ''],
  ['D10', 'Online payment by the buyer: what is the procedure?',
    `Built, switched off by default. Cash on delivery stays the rule. When the shop turns online payment on, the buyer receives a payment link (CIB or Edahabia) for the amount left to pay, valid 15 minutes: the team sends it from the order, or the AI sends it when the customer asks to pay online. Once paid, the order shows it.`,
    `The switch: ${L('/fr/settings/workspace')} › ${ui('Paiement en ligne')}.<br>The link: ${L('/fr/orders')} › open an order › ${ui('Lien de paiement')}.`,
    'online', 'To confirm before promising it: real payments need Djaber\'s merchant account with the payment provider in live mode.'],
  ['D11', 'Business rules and design of each feature: she wants them precisely.',
    `The form of the documentation has not been told to her yet. What is written today: 21 guides for the shop and 9 guides for the super admin (in French), a help centre inside the platform, and this document for the points of the two PVs.`,
    `Help inside the platform: ${L('/fr/help')} and ${L('/fr/help-center')}.`,
    'send', 'Three guides are out of date on points changed in December (13, 14, 30): to correct before sending.'],
];

const PV01_R = [
  ['R1', '37', 'The « Bitilla » page does not connect to the platform.',
    `Not reproduced without the real page. After ${ui('Connecter Facebook')} the platform now shows a ${ui('Rapport de connexion')}: one line per page, with the reason when a page is left out (not allowed to manage its messages, already connected to another shop…).`,
    `${L('/fr/channels')} › ${ui('Connecter Facebook')} › read the line of the page in the report.`,
    'waiting', 'To do together with the client: reconnect the page and read its line.'],
  ['R2', '37 (case 1)', 'Changing an order\'s quantity: 8 in stock, 5 held by this same order; the customer asks for 8 and the AI refuses.',
    `Fixed. The units held by the order now count as its own: with 8 in stock and 5 held by the order, 8 is accepted and 9 refused. If another order holds 2, the maximum is 6, and the AI says that maximum.`,
    `${L('/fr/orders')} › open the order › ARTICLES › ${ui('Modifier')}; and in the conversation with the AI.`,
    'online', 'The AI changes an order only while it is « Nouvelle » and not sent.'],
  ['R3', '80', 'Imported orders do not behave like orders that come from Messenger.',
    `Fixed. An imported order lives like any other: stock reserved, confirmed, sent, delivered, or cancelled with the stock given back. Its source is ${ui('Import')}. It has no conversation, so the customer gets no automatic message.`,
    `${L('/fr/orders/import')}; then ${L('/fr/orders')} with the filter ${ui('Source')}.`,
    'online', 'Importing the same file twice creates the orders twice: there is no warning for it yet.'],
  ['R4', '88', 'Waiting list: when a product is fully reserved, keep the next customer\'s name and phone to call them back.',
    `Built. The request is kept in ${ui('Commandes non finalisées')} with the product, the reason ${ui('Rupture de stock')} and the phone number. The team uses ${ui('Appeler le client')} or ${ui('Créer la commande')}.`,
    `${L('/fr/orders/unfinished')} › tab ${ui('À traiter')}`,
    'online', 'No automatic message when the product comes back in stock: the team calls.'],
  ['R5', '—', 'Interested customer: a customer who gave a phone number but did not finish must leave a trace.',
    `Built. A line is kept with the reason ${ui('Numéro laissé')}, ${ui('Produit choisi')} or ${ui('Rupture de stock')}. A new request after 6 h of silence gets its own line. The shop chooses one line per request or one line per conversation.`,
    `${L('/fr/orders/unfinished')}<br>Option: ${L('/fr/settings/options')} › ${ui('Commandes et livraison')} › ${ui('Commandes non finalisées')}.`,
    'online', ''],
  ['R6', '—', 'Reversed price in Messenger (14000 becomes 00041).',
    `Fixed. In an Arabic message the amount is written without an inner space (« 14000 دج »), so it can no longer be turned around. Product cards use the same form.`,
    `In Messenger, with an order in Arabic. The Arabic screens: ${L('/ar/orders')}.`,
    'online', 'Checked by tests; to confirm once on a real phone.'],
  ['R7', '60, 61, 69', 'Agents and pages: a page takes one agent, yet categories and products can be given to a second agent. What is it for?',
    `Explained on the screen. Rule: one page = one agent. Linking a page that is already taken moves it to the new agent, after confirmation. To sell several categories on one page, give them all to the agent of that page. A second agent is for a second page.`,
    `${L('/fr/agents')} › an agent › ${ui('Configuration')} › steps ${ui('Connaissances')} and ${ui('Canaux')} (the two explanation texts).`,
    'online', ''],
  ['R8', '86', 'Recommendations in the conversation: the AI must recommend related products at any time.',
    `Built. The agent suggests a related product right after the choice, later in the conversation and with the confirmation; a pack is offered at the recap. Three different products at most, counted per order by default (the count starts again after each order).`,
    `Rules: ${L('/fr/recommendations?view=cross')} › ${ui('Ventes croisées')}.<br>Limits: ${L('/fr/settings/options')} › ${ui('Agent IA')} › ${ui('Suggestions de produits')} and ${ui('Proposition du pack au récapitulatif')}.<br>Agent: step ${ui('Comportement')} › ${ui('Proposer des produits complémentaires')}.`,
    'online', 'Nothing is suggested without an active rule, and the agent\'s switch must be ticked.'],
];

const PV03_D = [
  ['D1', 'Product sold out of stock (row 45): the sentence « delivery may take longer » must go everywhere.',
    `Fixed. The sentence no longer appears, in the recap or in the confirmation, in any language. A shop that wants it can turn it back on.`,
    `${L('/fr/settings/options')} › ${ui('Agent IA')} › ${ui('Phrase de délai pour un produit vendu en rupture')}: ${ui('Ne rien dire')} (default) or ${ui('Prévenir le client')}.`,
    'online', ''],
  ['D2', 'Products missing from the list and the suggestions (row 55): stock 0 with the « rupture » option on, digital products, products just restocked.',
    `Fixed. The three kinds are given to the AI as orderable and can be suggested. A product at stock 0 without ${ui('Accepter les commandes en rupture de stock')} is not offered; the shop can choose to list it with the words « en rupture ».`,
    `In the conversation; to try it: ${L('/fr/agents')} › an agent › ${ui('Playground')}.<br>Option: ${L('/fr/settings/options')} › ${ui('Produits en rupture dans la liste de l\'agent')}.`,
    'online', 'To retest by the client with the real AI. A product must also be validated by Djaber before the AI sells it.'],
  ['D3', 'Excel import of orders (row 80): orders delivered to an office (stop desk) still give an error.',
    `Fixed. An office order is recognised (column « Type de livraison » = Bureau, or the stop-desk column), keeps the office price and asks for no street address. A file exported by Djaber comes back unchanged. If the office is not found, the order is imported with a warning and the office is chosen on the order.`,
    `${L('/fr/orders/import')} (help text ${ui('Livraison au bureau (stop desk)…')} and button ${ui('Télécharger un exemple (CSV)')}).`,
    'online', 'Finding the exact office needs a connected courier whose offices are loaded.'],
  ['D4', 'Page of each order (row 104): with several pages, which page did the order come from?',
    `Built. Each order shows its page, for example « FB · Boutique Amel »: in the list (column SOURCE, or small text under the number on a narrow screen), on the order, in the filter ${ui('Page')} and in the export (column « Canal »).`,
    `${L('/fr/orders')} (column SOURCE, filter ${ui('Page')}) › open an order › badge at the top.`,
    'online', 'Shown in the list only when the shop has several pages. Orders typed by hand or imported have no page.'],
  ['D5', 'Confirmed order shown as « Expédiée » (row 110) in one of her shops.',
    `Explained, and the shop now chooses. When ${ui('Envoi automatique au transporteur')} is on, confirming an order creates the parcel at once, and a created parcel made the order « Expédiée ». The shop can turn the automatic send off, or choose « Expédiée » only when the courier picks the parcel up.`,
    `${L('/fr/delivery/couriers')} › switch ${ui('Envoi automatique au transporteur')}.<br>${L('/fr/settings/options')} › ${ui('Commandes et livraison')} › ${ui('Passage à « Expédiée »')}: ${ui('À la création du colis')} (default) or ${ui('Au ramassage par le transporteur')}.`,
    'online', 'That her shop has the automatic send on is the likely cause: to read on her shop.'],
  ['D6', 'Courier chosen by the customer (Mr Djaber): the AI asks which delivery company the customer wants, without insisting; the admin can record or change it on the call. Information only.',
    `Built. At the recap the AI asks once which delivery company the customer prefers, without insisting. The answer is written on the order as ${ui('Société de livraison souhaitée')} (« choisie par le client », « choisie par vous » or « la moins chère pour cette livraison »). The team records or changes it on the order and in the confirmation call. It is information only: at sending, the shop still picks the courier freely, and the send window only recalls the wish in one line.`,
    `Option: ${L('/fr/settings/options')} › ${ui('Agent IA')} › ${ui('Société de livraison : demander au client')}.<br>On the order: ${L('/fr/orders')} › open an order › block ${ui('Société de livraison souhaitée')} › ${ui('Noter ou changer la société')}.`,
    'online', 'Online since 23/12/2026. Needs at least two active delivery companies in the shop. Not in the hand-typed order form, the lists, the exports or the mobile app.'],
  ['D7', 'Courier name shown to the customer (Mr Djaber): each solution shows the name the customer knows (a Guepex account shown as « Yalidine »).',
    `Built. Wherever a delivery company is named to a customer, the name is the ${ui('Nom affiché')} of the courier account: answers of the AI, the delivery-company question, the « en route » message, message templates, the public tracking page. Without a ${ui('Nom affiché')}, the public name of the company is used. The shop's own screens do not change.`,
    `${L('/fr/delivery/couriers')} › open a courier › ${ui('Nom affiché')}.<br>What the customer reads: the tracking page djaber.vercel.app/fr/s/[code] and the conversation.`,
    'online', 'Online since 23/12/2026.'],
  ['D8', 'Companies grouped by EcoTrack (Mr Djaber): every company in EcoTrack must be shown.',
    `Built. When a shop adds EcoTrack it chooses its company in a list ${ui('Société de livraison')} of 22 companies, plus ${ui('Autre')}: the address fills in by itself and the company's name is proposed as the name shown to customers (D7). Several EcoTrack companies can be connected side by side, each under its own name.`,
    `${L('/fr/delivery/couriers')} › ${ui('+ Ajouter un transporteur')} › EcoTrack › ${ui('Société de livraison')}.`,
    'online', 'Online since 23/12/2026. The 22 names come from public lists and were not checked one by one with EcoTrack.'],
  ['D9', 'Choice by delivery mode (Mr Djaber): stop desk, the AI asks which company; home delivery, no choice: the cheapest company.',
    `Built, as the default of the option of D6: ${ui('Demander pour une livraison au bureau')}. For a home delivery the AI does not ask: the cheapest company is written on the order when its prices are known. Two other choices: ${ui('Ne pas demander')} and ${ui('Demander pour chaque commande')}.`,
    `${L('/fr/settings/options')} › ${ui('Agent IA')} › ${ui('Société de livraison : demander au client')} (three choices).`,
    'online', 'Online since 23/12/2026. « Cheapest » is written on the order as information: it does not choose the courier of the parcel.'],
  ['D10', 'Delivery fee difference (Mr Djaber): the merchant charges 400 DA where the courier costs 500 DA; the platform must show what he loses.',
    `Built. The difference = the courier's price minus the price paid by the customer. It is shown as ${ui('DE VOTRE POCHE')} when the shop pays, and as ${ui('VOUS GARDEZ')} when the customer pays more than the courier costs. Three places: the fee grid (per wilaya, home and office), each order, and the delivery statistics (total paid from the shop's pocket over the period). When the courier's price is not known, nothing is shown: never a false 0.`,
    `${L('/fr/delivery/fees')} › column ${ui('DE VOTRE POCHE')}.<br>${L('/fr/orders')} › open a sent order › ${ui('DE VOTRE POCHE')} (« transporteur … − facturé au client … »).<br>${L('/fr/analytics/delivery')}`,
    'online', 'Online since 23/12/2026. The merchant\'s own price always wins over the courier\'s: the AI announces the price of the shop\'s grid.'],
  ['D11', 'Value of losses and breakage (Ms Seba): units taken out as lost or broken show as a quantity; where is their cost in money?',
    `Built. Every stock movement keeps the purchase price of that moment, and the journal shows its value (quantity × purchase price). A tile gives the total of ${ui('pertes et casse')} over the period, with the number of units. When a unit is taken out as lost or broken, the window says ${ui('Valeur qui sort du stock : …')}. Without a purchase price the value is « — », never 0 DA.`,
    `${L('/fr/movements')} › column ${ui('VALEUR')} and the tile ${ui('pertes et casse')}.`,
    'online', 'Online since 23/12/2026. Movements made before that upload take today\'s purchase price of their product: the price of the time was not kept.'],
  ['D12', 'Reviews of Djaber (Ms Seba): after 4 or 5 stars, invite the customer to review Djaber\'s Facebook page, Android app and iPhone app.',
    `Built. After a note of 4 or 5 the customer is thanked, then reads ${ui('Vous pouvez aussi donner votre avis sur Djaber :')} with the links. The three links are typed once by the super admin; a link left empty is not sent, and with the three empty there is no invitation.`,
    `Back office: ${L('/fr/backoffice/settings?section=rules')} (section ${ui('Règles & limites')}) › ${ui('Avis sur Djaber')}: the link of the Facebook page, of the Android application and of the iPhone application.`,
    'online', 'Online since 23/12/2026. The three links are still to be given by Djaber: until then no invitation is sent.'],
  ['D13', 'Export of satisfied customers for ads (Ms Seba).',
    `Not built: outside the current scope, by the founder's decision of 22/12/2026.`,
    `—`, 'notbuilt', ''],
  ['D14', 'PV-01 points still unanswered: D10 (buyer\'s online payment) and D11 (rules and design of each feature).',
    `D10 is answered in this document (PV-01, row D10). D11: the form of the documentation is still to be sent.`,
    `See PV-01 D10 and D11 above.`, 'send', ''],
  ['D15', 'Explain some parts of the platform (Ms Seba): Integrations, recommendations and alternative suggestions; super admin Reports, Jobs & health, AI providers, Platform settings, trust level.',
    `Explained in the table « PV-03 D15 — the parts she asked about » below, one line per part with its address.`,
    `See the table below.`, 'answer', 'The guides that go with it are still to be sent (PV-01 D11).'],
  ['D16', 'AI moderation of products (reminder of PV-01 D1).',
    `Built: see PV-01 D1.`,
    `${L('/fr/backoffice/moderation')} › tab ${ui('Produits à valider')} › block ${ui('Validation par l\'IA')}.`,
    'online', 'Online since 23/12/2026.'],
];

const PV03_Q = [
  ['Q1', '37 (case 2)', 'Orders CMD-1004 and CMD-1017 could not be changed through the agent: what did she want to change, and what message did she see?',
    `Her answer is still expected. Since then the AI changes the quantity of an order that is still « Nouvelle » (PV-01 R2).`, `—`, 'waiting', ''],
  ['Q2', '61', 'The link between AI agents and categories: does our explanation suit her?',
    `The explanation is now written on the screen (PV-01 R7). Her answer is still expected.`, `${L('/fr/agents')} › an agent › ${ui('Configuration')} › ${ui('Connaissances')}.`, 'waiting', ''],
  ['Q3', '—', 'Has the domain name been obtained?', `Her answer is still expected. Until then the platform stays on djaber.vercel.app.`, `—`, 'waiting', ''],
];

const D15 = [
  ['Shop — Intégrations', L('/fr/settings/integrations'), `Three tabs: ${ui('Google Sheets')} (orders copied to a sheet, one way only), ${ui('Clés API')} and ${ui('Webhooks sortants')} (for a developer who links another tool). What is open depends on the plan.`],
  ['Shop — Recommandations', L('/fr/recommendations?view=cross'), `${ui('Ventes croisées')} holds the rules the agent follows: a product to add, a better product, a pack. The tabs ${ui('Recommandations')} and ${ui('Historique')} are advice on stock, prices and purchases.`],
  ['Shop — alternative suggestions', `${L('/fr/agents')} › an agent › ${ui('Configuration')}`, `The setting ${ui('Produits en rupture')} decides whether the agent proposes an available product of the same category when the one asked for is out of stock. Otherwise it only says the product is not available.`],
  ['Back office — Signalements', `${L('/fr/backoffice/moderation?tab=reported')}<br>also the tabs ${ui('Clients signalés')}, ${ui('Réponses de l\'IA signalées')}, ${ui('Mots, marques et numéros interdits')}`, `Reports about a shop, a product, a customer or a text of the AI; each one is closed with a decision and a note. The tab ${ui('Mots, marques et numéros interdits')} holds the blocked words and brands, the blocked phone numbers and the automatic rules.`],
  ['Back office — Tâches & santé', `${L('/fr/backoffice/settings?section=jobs')} (section ${ui('Tâches en échec')})<br>${L('/fr/backoffice/support?tab=incidents')} (tab ${ui('Incidents')})`, `What the platform does in the background and what failed, with the reason; a failed task can be replayed. The incidents shown to the shops are declared and closed in the tab ${ui('Incidents')}.`],
  ['Back office — Fournisseurs IA', `${L('/fr/backoffice/ai?tab=models')} (tab ${ui('Modèles & fournisseurs')})`, `The keys of the AI companies, the models, and which model answers. Actions: ${ui('Tester les clés')}, ${ui('Modifier le routage')}, ${ui('Forcer la bascule')} (answer with the backup model), ${ui('Lever la bascule')}. The other tabs give the use, the costs, the quality of the answers and the general instructions of the AI.`],
  ['Back office — Paramètres plateforme', `${L('/fr/backoffice/settings')}<br>Meta application: ${L('/fr/backoffice/social/meta')}`, `Six sections: ${ui('Application & service')}, ${ui('Règles & limites')}, ${ui('Contenus')}, ${ui('Offres')}, ${ui('Équipe')}, ${ui('Tâches en échec')}. Every change asks for a reason and is written in the journal: ${L('/fr/backoffice/journal')}.`],
  ['Back office — Niveau de confiance', `${L('/fr/backoffice/shops')} › ${ui('Actions')} › ${ui('Niveau de confiance')}<br>${L('/fr/backoffice/moderation?tab=shops')} (tab ${ui('Boutiques à surveiller')})`, `Four levels: ${ui('NOUVEAU')}, ${ui('STANDARD')}, ${ui('DE CONFIANCE')}, ${ui('SURVEILLANCE')}. The level decides whether a shop's products can be validated automatically; under ${ui('SURVEILLANCE')} a moderator reads everything.`],
];

const pill = (s) => `<span class="st st-${s}">${STATES[s][0]}</span>`;
const rowsD = (rows) => rows.map(([no, point, how, where, state, note]) => `<tr><td class="no">${no}</td><td>${point}</td><td>${how}${note ? `<div class="note">${note}</div>` : ''}</td><td class="where">${where}</td><td class="state">${pill(state)}</td></tr>`).join('\n');
const rowsR = (rows) => rows.map(([no, row, point, how, where, state, note]) => `<tr><td class="no">${no}</td><td class="rowno">${row}</td><td>${point}</td><td>${how}${note ? `<div class="note">${note}</div>` : ''}</td><td class="where">${where}</td><td class="state">${pill(state)}</td></tr>`).join('\n');
const headD = `<thead><tr><th style="width:4%">No.</th><th style="width:21%">What the client asks, in short</th><th style="width:36%">How it is solved</th><th style="width:30%">Where to see it</th><th style="width:9%">State</th></tr></thead>`;
const headR = `<thead><tr><th style="width:4%">No.</th><th style="width:6%">Row</th><th style="width:19%">The point, in short</th><th style="width:34%">How it is solved</th><th style="width:28%">Where to see it</th><th style="width:9%">State</th></tr></thead>`;

const all = [...PV01_D.map((r) => r[4]), ...PV01_R.map((r) => r[5]), ...PV03_D.map((r) => r[4]), ...PV03_Q.map((r) => r[5])];
const count = (s) => all.filter((x) => x === s).length;
const afterUpload = [...PV01_D.filter((r) => r[4] === 'ready').map((r) => 'PV-01 ' + r[0]), ...PV03_D.filter((r) => r[4] === 'ready').map((r) => 'PV-03 ' + r[0])];

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber — points of PV-DJABER-01 and PV-DJABER-03: how each one is solved and where to see it</title>
<style>
@page { size: A4 landscape; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 8.6pt; line-height: 1.38; color: #1b1b1b; margin: 0; }
h1 { font-size: 16pt; margin: 0 0 2pt; }
h2 { font-size: 12pt; margin: 14pt 0 2pt; padding-top: 6pt; border-top: 2px solid #1b1b1b; break-after: avoid; }
h3 { font-size: 9.6pt; margin: 10pt 0 4pt; break-after: avoid; }
p { margin: 3pt 0; }
.meta { color: #555; font-size: 8pt; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 2pt 0 6pt; }
th { text-align: left; font-size: 7.4pt; letter-spacing: .03em; text-transform: uppercase; background: #1b1b1b; color: #fff; padding: 4pt 5pt; }
td { vertical-align: top; padding: 4.5pt 5pt; border-bottom: 1px solid #d5d5d5; overflow-wrap: anywhere; }
tr { break-inside: avoid; }
td.no { font-weight: 700; }
td.rowno { color: #555; }
td.where { font-size: 8.1pt; }
a { color: #0b57d0; text-decoration: none; }
.ui { font-weight: 600; white-space: normal; }
.note { margin-top: 3pt; color: #6a4b00; font-size: 7.9pt; }
.st { display: inline-block; font-size: 6.9pt; font-weight: 700; letter-spacing: .04em; padding: 1.5pt 4pt; border-radius: 3pt; white-space: nowrap; }
.st-online { background: #dff3e4; color: #145a2a; }
.st-ready { background: #fff0cc; color: #7a5200; }
.st-answer { background: #e3ecfb; color: #173f85; }
.st-send { background: #fde2e0; color: #8a1c14; }
.st-waiting { background: #ececec; color: #444; }
.st-notbuilt { background: #ececec; color: #444; }
.legend td { border: 0; padding: 2pt 5pt; }
.box { border: 1px solid #c9c9c9; border-radius: 4pt; padding: 6pt 8pt; margin: 6pt 0; break-inside: avoid; }
.box.warn { background: #fff8e6; border-color: #e5c97a; }
.box.ok { background: #eaf6ee; border-color: #9fd0ae; }
ul { margin: 3pt 0 3pt 14pt; padding: 0; }
li { margin: 1.5pt 0; }
</style></head><body>
<h1>Djaber — the points of the two PVs: how each one is solved, and where to see it</h1>
<p class="meta">PV-DJABER-01 (29/11/2026) and PV-DJABER-03 (16/12/2026) · same points and same numbers as the document of 22/12/2026 « the points of the two PVs, explained in short » · first prepared 23/12/2026, <b>updated 24/12/2026 after the uploads of 23/12 and 24/12/2026</b> (SYMLOOP)</p>
<p>For each point: what was done, and the address of the screen where it is seen. The addresses are those of the platform online, ${L('', 'djaber.vercel.app')}; open them after signing in (the addresses that contain <b>/backoffice/</b> are those of the new back office, online since 23/12/2026, and need a super admin account; the former <b>/admin/</b> screens still open). Texts between « » are the words written on the screen, in French. Row numbers are those of Ms Lella Seba's Excel test file.</p>
<table class="legend"><tbody>
${Object.entries(STATES).filter(([k]) => count(k) > 0).map(([k, [, d]]) => `<tr><td style="width:11%">${pill(k)}</td><td>${d} <b>${count(k)}</b> point${count(k) > 1 ? 's' : ''}.</td></tr>`).join('\n')}
</tbody></table>
<div class="box ok"><b>Read this first.</b> The ten points that were marked « AFTER UPLOAD » in the version of 23/12/2026 (PV-01 D1, D2; PV-03 D6, D7, D8, D9, D10, D11, D12, D16) are <b>online since 23/12/2026</b>, together with the new back office. ${count('online')} points of ${all.length} can be checked today at their address. What is left is in « What is still open », at the end.</div>
<div class="box ok"><b>New on 24/12/2026 — PV-01 D4, reminders.</b> Each shop now chooses how many reminders a silent customer gets (none, 1, 2 or 3, always inside the 24 hours), and reminders are paid in credits. <b>The choice by default is « Aucune relance »: since 24/12/2026 no shop sends reminders until it chooses a number</b> in ${L('/fr/settings/options')}. The price per reminder, and whether reminders are reserved to some plans, is set by the administrator in ${L('/fr/backoffice/settings')} › ${ui('Règles & limites')}.</div>

<h2>PV-DJABER-01 — 29/11/2026 — presentation of the platform (session 1)</h2>
<h3>Requests and questions of the client (D1 – D11)</h3>
<table>${headD}<tbody>
${rowsD(PV01_D)}
</tbody></table>
<h3>Rows of her test sheet detailed in the meeting (R1 – R8)</h3>
<table>${headR}<tbody>
${rowsR(PV01_R)}
</tbody></table>

<h2>PV-DJABER-03 — 16/12/2026 — follow-up of the test sheet and new requests</h2>
<h3>Requests and questions of the client (D1 – D16)</h3>
<table>${headD}<tbody>
${rowsD(PV03_D)}
</tbody></table>
<h3>PV-03 D15 — the parts she asked about</h3>
<table><thead><tr><th style="width:19%">Part</th><th style="width:31%">Address</th><th style="width:50%">What it does</th></tr></thead><tbody>
${D15.map(([p, a, w]) => `<tr><td class="no">${p}</td><td class="where">${a}</td><td>${w}</td></tr>`).join('\n')}
</tbody></table>
<h3>Questions to the client, not covered in the meeting (Q1 – Q3)</h3>
<table>${headR}<tbody>
${rowsR(PV03_Q)}
</tbody></table>

<h2>What is still open</h2>
<div class="box"><b>SYMLOOP still owes</b><ul>
<li>PV-01 D8: the written answer on her list of delivery « packages » (it needs her list, company by company).</li>
<li>PV-01 D11 / PV-03 D14 – D15: the documentation. Three illustrated documents were prepared on 23/12/2026 (the client space, the back office, the technical data of the project) and wait for a last reading before they are sent; three older guides (13, 14, 30) are still to be corrected.</li>
<li>PV-01 D1 / PV-03 D16: a trial of the AI reading of products with the real model, on darija and disguised spellings.</li>
<li>A retest by our tester of the ten points put online on 23/12/2026, on djaber.vercel.app.</li>
</ul></div>
<div class="box"><b>Needs Djaber or the client</b><ul>
<li>PV-01 R1: reconnect the « Bitilla » page together and read its line in the connection report.</li>
<li>PV-03 D12: the three links (Facebook page, Android application, iPhone application).</li>
<li>PV-01 D10: the merchant account of Djaber with the payment provider, in live mode, before real online payments by buyers.</li>
<li>PV-03 D5: a look at the automatic send of the shop where the order became « Expédiée ».</li>
<li>PV-03 Q1 – Q3: her answers.</li>
</ul></div>
<p class="meta">How the points were checked: by reading the code of the platform and by automated tests run with simulated Meta, couriers, AI model and payment. The real AI model, a real phone and the real « Bitilla » page were not part of these checks; where that matters it is written under the point. On 23/12/2026 the version online (server and web site) was compared with the version that was tested: they are the same.</p>
</body></html>`;

writeFileSync(resolve(here, 'PV-POINTS-SOLVED.html'), html, 'utf8');
console.log(JSON.stringify({ points: all.length, ...Object.fromEntries(Object.keys(STATES).map((k) => [k, count(k)])) }));
