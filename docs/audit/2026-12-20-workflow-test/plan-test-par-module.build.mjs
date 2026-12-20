// Builds PLAN-TEST-PAR-MODULE.html (then printed to PDF with Playwright): the manual test plan by module for 21/12.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));

// who: A = sales side, B = AI side. auto = result of the automatic workflow test of 20/12 for this module.
const modules = [
  {
    name: 'Account, shop and members',
    menu: 'Sign-up and login pages · « Paramètres » (Profil, Sécurité, Boutique, Membres, Mode de stock, Notifications, Zone de danger)',
    who: 'B', min: 40, auto: 'Roles: 27 cases, 26 OK',
    what: 'How a merchant enters the platform and who can do what inside a shop. A shop has one owner; the owner invites members as admin or operator. Each role sees fewer menus and fewer buttons than the one above it. « Mode de stock » switches the shop between simple and advanced: the advanced mode adds the menus « Mouvements », « Fournisseurs », « Achats », « Ventes », « Caisse » and « Inventaires ».',
    test: [
      'Sign up a new shop, confirm the e-mail, finish the first-steps screens, log out and log in again.',
      'Wrong password, forgotten password, change of password, two-step code if it is switched on.',
      'Invite one admin and one operator. Log in as each one: check which menus are missing and which buttons are greyed, and that every greyed button says why.',
      'As admin: read « Plan & facturation » but every buy / pay button is greyed. As operator: no « Plan & facturation » entry at all.',
      'Type the address of a page the role may not open: the page says « Accès refusé », nothing is shown.',
      'Switch « Mode de stock » from simple to advanced and back: the six advanced menus appear and disappear; no data is lost.',
      'Change the shop name, logo, language. Remove a member: that member is logged out and can no longer enter.',
    ],
    known: ['Rows 60 / 61 / 69: the agent screen says « one page = one agent » but does not explain pages and categories (an explanation is owed to the client).'],
    hand: ['The whole sign-up path and password pages were not part of the automatic test.'],
  },
  {
    name: 'Pages connectées (Facebook and Instagram)',
    menu: '« IA & CANAUX » › « Pages connectées » · page detail (Messages, IA, Analyse, Historique)',
    who: 'B', min: 40, auto: 'Not covered (the local copy uses a fake Meta)',
    what: 'The link between a shop and its Facebook pages and Instagram accounts. Without a connected page no message arrives and the AI answers nobody. Each page can have its own agent, can be paused, disconnected and reconnected.',
    test: [
      'Connect a test Facebook page, then its Instagram account. Both appear with their name and status.',
      'Send a message to the page from a personal account: it arrives in « Boîte de réception » under the right page.',
      'Pause the AI on one page: messages still arrive, the AI no longer answers on that page only.',
      'Disconnect the page, send a message, reconnect: say what happened to the message sent in between.',
      'Connect a page that is already connected to another shop: the refusal must say why.',
      'Open each tab of the page detail (Messages, IA, Analyse, Historique): figures and lists load and match the conversations of that page.',
    ],
    known: ['PV-01 R1: the page « Bitilla » does not connect (to verify with the real page — it cannot be reproduced on a copy).'],
    hand: ['Everything in this module needs the real Meta: it is a priority by hand.'],
  },
  {
    name: 'Agents IA',
    menu: '« IA & CANAUX » › « Agents IA » · agent › Configuration, Insights, chat de test',
    who: 'B', min: 90, auto: 'AI: 103 cases (44 in the test chat with a fake model, 59 scripted conversations), 77 as expected',
    what: 'The AI seller. An agent reads the customer\'s message, searches the shop\'s validated products, answers in the customer\'s language (French, Arabic, darija in Arabic or Latin letters, English), writes a recap, and creates the order when the customer says yes. The server writes the recap, the confirmation, the product list and the reminders itself; the model writes the rest. The agent also sends two reminders (after 1 h and 23 h of silence) and asks for a review after delivery.',
    test: [
      'Ask for a product by name, by category, and « what do you sell? », in French, Arabic, darija (both scripts). Every product and price named must exist in the shop.',
      'Order to the end: recap (products, quantity, delivery fee for home and for office, total), « oui » → order « Nouvelle » with the same figures.',
      'Quantity above the stock, product at stock 0 with and without « Accepter les commandes en rupture de stock », product fully reserved, digital product, product just restocked.',
      'Change the order and cancel it while it is « Nouvelle »; then confirm it in the shop and ask again: the AI must hand over to the team.',
      '« Où est ma commande ? » with no order, one order, several orders, a shipped order.',
      'Pack: with an active pack rule, the recap offers the second product; answer « pack », then « non » on another try.',
      'Reply time: time 10 answers with the delay at 3 s, then at 1 s (agent › Configuration › Comportement). Do it once on a shop with a long catalogue.',
      'Reminders at 1 h and 23 h; review question after an order is « Livrée »; rating 5 stars and 2 stars.',
      'Credits: with 0 credit the AI stops answering and the shop is told why.',
    ],
    known: [
      'Row 45 (PV-03 D1, « à l\'étude »): the delivery-delay sentence is in the recap and the confirmation, in every language.',
      'Row 94: the card with photo is sent for a product that cannot be ordered; the card can leave before the text.',
      'Row 88 (PV-01 R5): the row in « Commandes non finalisées » keeps the old product and the old reason.',
      'Row 100: « CMD-1002 (20/12) » without the year; a product name misspelled by the AI reaches the customer.',
      'The pack comes back every 2 hours, even after the customer bought the second product (question open with the client).',
      'The search matches pieces of words: « mon numéro » returns « Montre dorée ».',
    ],
    hand: [
      'Everything that depends on the REAL model: invented products (rows 55 / 93), the alternative offered when out of stock, the list on a general question, a confirmed cancellation.',
      'Row 86 on the real Messenger: Houssem saw nothing offered on 20/12, the scripted test sees the pack line. Settle it tomorrow.',
      'PV-01 D2: reply time with a long catalogue and the real model.',
    ],
  },
  {
    name: 'Boîte de réception and File d\'attente',
    menu: '« Boîte de réception » · conversation · « File d\'attente » · Paramètres › Réponses rapides, Messages système',
    who: 'B', min: 45, auto: 'Not covered as a module (used inside the AI cases)',
    what: 'Where the team reads and answers conversations. A conversation is handled by the AI until the AI hands it over or a member takes it; then a human answers, and can give it back to the AI. « File d\'attente » lists what waits for a human. Quick replies and system messages are the shop\'s own texts.',
    test: [
      'A new message appears without reloading; unread counters in the menu follow.',
      'Take a conversation over: the AI stops answering it. Give it back: the AI answers again.',
      'Answer with text, a photo, a quick reply. The message arrives in Messenger / Instagram.',
      'Filters (page, status, unread, assigned) and search; the filter stays in the address after a reload.',
      'A conversation handed over by the AI appears in « File d\'attente » with its reason; handle it, it leaves the list.',
      'Create an order from a conversation: the order shows « FB · page » and the conversation shows the order.',
      'The 24-hour window: after 24 h without a customer message, say what the screen allows and what it says.',
      'Edit a system message and a quick reply, then check the new text is the one sent.',
    ],
    known: [
      'The thread says « Commande … créée par l\'IA » for an order created by hand from the conversation.',
      'After a confirmed order the customer gets two general sentences in a row, without the reason.',
    ],
    hand: ['The real rendering in Messenger and Instagram (order of text and cards, reversed prices in Arabic — PV-01 R6) can only be seen on a phone.'],
  },
  {
    name: 'Produits, Services and Catégories',
    menu: '« STOCK » › « Produits », « Services », « Catégories » · product page · product import',
    who: 'B', min: 60, auto: 'Moderation: 35 cases, 29 OK · product import / export inside 24 cases',
    what: 'The catalogue the AI sells from. A product has a price, photos, a category, optional variants (size, colour) each with its own stock, and the option « Accepter les commandes en rupture de stock ». A service is a product without delivery. Every new product waits for « validation Djaber » (moderation by the platform); while it waits, or if it is refused, the AI does not see it.',
    test: [
      'Create a simple product, a product with variants, a digital product, a service. Each field saves; photos upload; the list shows them.',
      'Validation: a clean product, a product with a forbidden word, a product with a protected brand. Status on the list and on the product page; the reason of a refusal is readable.',
      'Correct a refused product and submit it again; contest a refusal (appeal).',
      'Change name, price, description, photo and stock of a VALIDATED product: it stays « VALIDÉ DJABER » (row 71).',
      'Archive, restore, delete, duplicate; bulk actions on several products.',
      'Categories: create, rename, move a product, delete a category that still has products.',
      'Import products from the Excel model, export them, import the export again: nothing is lost or doubled.',
      'On a laptop screen: can you see, on the list, which products wait for validation?',
    ],
    known: [
      'After an appeal is maintained, the product stays « CONTESTATION EN COURS » with no « Modifier et resoumettre » (new, found 20/12).',
      'The refusal notification carries no reason; some technical words are shown (« variants », « warranty »).',
      'The columns IA and VALIDATION DJABER are hidden under 1536 px.',
      'An order form accepts products that wait for validation or were refused.',
    ],
    hand: ['On the live platform, check the setting « Valider manuellement tous les produits »: when it is on, every product waits for a moderator.'],
  },
  {
    name: 'Stock',
    menu: '« STOCK » › « Tableau de bord stock », « Mouvements », « Inventaires »',
    who: 'A', min: 45, auto: 'Stock: 28 cases, 22 OK',
    what: 'How many units the shop has and where they went. An order that is « Nouvelle » RESERVES its units (stock unchanged); confirming it takes them OUT; cancelling gives them back. Manual movements (« Entrée », « Sortie », adjustment), purchases and sales also move the stock. Each variant has its own stock. A threshold raises a low-stock alert.',
    test: [
      'Follow one product through: order new (reserved), confirmed (out), cancelled (back), returned with and without restocking. Check stock, reserved, available and the movement lines each time.',
      'Manual « Entrée » and « Sortie » with a note; a « Sortie » larger than the stock.',
      'Variants: an order on size M must not touch size L.',
      'Threshold: go under it → alert on the dashboard and a notification; go back above → alert gone.',
      'Two orders on the last units: the second one must be refused or warned.',
      'Inventory count (« Inventaires »): count a product differently from the system, validate, check the adjustment movement.',
      '« Tableau de bord stock »: value at cost and at retail equal the sum over products.',
    ],
    known: [
      'Row 95: a quantity above the stock is accepted with no warning and no « Forcer »; the order then cannot be confirmed (« Stock insuffisant … »).',
      'A product sold beyond its stock shows « réservé » units for a new order.',
      'The movements page has no note column.',
    ],
    hand: ['Inventory counts were not part of the automatic test.'],
  },
  {
    name: 'Commandes',
    menu: '« Commandes » · new order · order page · print · « Commandes non finalisées » · order import and export',
    who: 'A', min: 90, auto: 'Orders: 60 cases, 57 OK · import / export: 24 cases, 17 OK',
    what: 'The heart of the shop. An order comes from the AI, from a member typing it, or from an imported file. It goes « Nouvelle » → « Confirmée » → « En préparation » → « Expédiée » → « Livrée », or is cancelled or returned. What can be edited depends on the status. « Commandes non finalisées » lists customers who stopped before ordering (cart left, out of stock, phone number left).',
    test: [
      'Create by hand: home, office, service; simple product and variants; discount; deposit. Total = products + delivery fee − discount.',
      'Walk the whole status path, then cancel at each step and return after « Expédiée ». After every step check status, stock, payment and the history line.',
      'Edit items, contact, address and note at each status (new / confirmed / preparing: all; shipped: items locked; delivered, cancelled, returned: read only, notes allowed).',
      'Stock 8, order of 5: raise it to 8 (accepted), to 9 (refused with the figures).',
      'The list: filters, search, tabs, « Affichage » columns, saved views, bulk actions on several orders, the page label and the « Page » filter.',
      'Print an order. Export to Excel and CSV; open the files.',
      'Import: home orders with wilaya and commune; a file with errors; the same file twice.',
      '« Commandes non finalisées »: get a row from a chat, mark it « traitée », create the order from it.',
    ],
    known: [
      'Row 80 (PV-03 D3): an imported OFFICE order comes back as home at the home fee, or is refused « Adresse invalide »; « bureau », « stop desk », « مكتب » are refused; the ZR Express export is not accepted back.',
      'Saving items on an order shipped in the meantime shows « Passage shipped → shipped impossible. ».',
      'A service order typed by hand cannot be confirmed (« Adresse et wilaya requises pour confirmer. »).',
      'A pack discount is not applied to an order typed by hand. No duplicate detection at import.',
      'Row 104, export: an Instagram account is written « \'@… » in the « Canal » column.',
    ],
    hand: ['Row 104 on the client\'s real screen: under 1536 px the page name is small grey text under the order number, and it disappears when « Source » is unticked in « Affichage ».'],
  },
  {
    name: 'Livraison & suivi',
    menu: '« Livraison & suivi » · « Transporteurs » · « Tarifs » · tracking page sent to the customer · labels',
    who: 'A', min: 75, auto: 'Delivery: 45 cases, 40 OK (fake couriers)',
    what: 'How a confirmed order becomes a parcel. The shop connects courier accounts (ZR Express, Yalidine / Guepex, EcoTrack companies) or delivers itself (« Livraison propre »). The fee grid gives the price per wilaya for home and office. With « Envoi automatique au transporteur » on, confirming an order creates the parcel at the default courier and the order becomes « Expédiée ». The courier then reports each step; the customer gets messages and a tracking page.',
    test: [
      'Add a courier account, test the connection, make it the default; two EcoTrack accounts side by side.',
      'Fee grid: home and office price per wilaya, free-delivery threshold; the order form and the AI use the same price.',
      'Automatic send OFF: confirm → « Confirmée », « Non envoyée ». ON: confirm → parcel and « Expédiée ».',
      'Send one order by hand; send several at once from the orders list; an order that cannot be sent is listed with its reason.',
      'Follow a parcel: created, picked up, in transit, out for delivery, delivered; failed delivery and new attempt; return with and without restocking.',
      'Change the courier of an order; cancel a parcel; the address is locked while a parcel exists.',
      'Print the label; open the tracking page as a customer; read the messages the customer receives at each step.',
      'Own delivery: mark shipped, delivered, returned without any courier.',
    ],
    known: [
      'A parcel returned without restocking still shows « Retournée · stock réintégré ».',
      'With automatic send on, an order created directly as « Confirmée », or an office order without an office, gets no parcel and nothing says why.',
      'At delivery the customer gets only the review question; « a été livrée. Merci ! » is never sent (to decide).',
      'A shop without courier shows « Envoyer au transporteur » as usable; the tracking page of an own delivery speaks of « le transporteur ».',
    ],
    hand: [
      'Real couriers only: sending while the courier is down, keys the courier refuses, the couriers\' limit on several orders at once (« about 20 »). Every real send creates a REAL parcel: decide before testing.',
      'PV-03 D5 (row 110): read the automatic-send switch in the client\'s own shop.',
    ],
  },
  {
    name: 'Clients',
    menu: '« Clients » · client page',
    who: 'A', min: 25, auto: 'Client totals checked inside the numbers cases',
    what: 'One card per customer, found by phone number. It gathers the customer\'s orders, conversations, totals and notes. A customer who orders again with the same phone is reused, not created twice.',
    test: [
      'An order with a new phone creates the client; a second order with the same phone goes on the same card.',
      'The card: orders, total spent, delivered / returned counts match the orders.',
      'Edit name, phone, address, note; search by name and by phone; filters.',
      'Block or mark a customer if the screen offers it, and check what changes for the AI and for orders.',
      'Export the clients; open the file.',
      'Two customers with the same name and different phones stay two cards.',
    ],
    known: ['There is no clients import.', 'An out-of-stock row keeps a placeholder name (« Client 0026 ») although the customer wrote his name.'],
    hand: ['The client screens were not tested as a module on 20/12.'],
  },
  {
    name: 'Achats, Fournisseurs, Ventes and Caisse',
    menu: '« STOCK » › « Fournisseurs », « Achats », « Ventes », « Caisse » (advanced stock mode only)',
    who: 'A', min: 60, auto: 'Cash and totals checked inside the numbers cases; screens not covered',
    what: 'The shop\'s back office in advanced mode. A purchase from a supplier brings units IN at a cost price. A sale at the counter takes units OUT and brings money in, without delivery. The cash register lists every entry and exit of money: delivered orders, sales, expenses, supplier payments.',
    test: [
      'Create a supplier; create a purchase of 10 units at a cost; receive it: stock +10, a movement, the cost price of the product follows.',
      'Edit and cancel a purchase; pay it in part, then in full.',
      'Create a counter sale of 2 units: stock −2, cash +amount, the sale appears in the revenue of the day.',
      'Cancel the sale: stock and cash come back.',
      'Cash register: add an expense and a manual entry; the balance = entries − exits; close the day if the screen offers it.',
      'A delivered order adds its amount to the cash; a returned one takes it back.',
      'Exports of purchases, sales and cash.',
    ],
    known: ['Row 85: the supplier list of a report filter stops at 100, with no hint and no search.'],
    hand: ['These four screens were not tested as a module on 20/12: full pass by hand.'],
  },
  {
    name: 'Recommandations',
    menu: '« STOCK » › « Recommandations » (Ventes croisées, conseils de stock, Historique)',
    who: 'B', min: 30, auto: 'Recommendations: 9 cases, all OK',
    what: 'Two helpers. « Ventes croisées » holds the rules the AI uses to offer a second product: related product, higher version, or pack with a discount. Rules are found automatically from past orders (« Générer ») or written by hand. Stock advice gives cards: restock this product, change this price.',
    test: [
      '« Générer » on a shop with orders: rules appear with their type and score; a second click within 10 minutes is refused.',
      'Manual rule of each type; edit, switch off, delete; the same pack the other way round is refused; the discount must be lower than each price.',
      'Then check in the test chat that the AI uses the rule (see Agents IA).',
      'Stock advice: « Régénérer maintenant », then ignore one card, postpone one (« Rappeler dans 7 j »), apply one.',
      '« Historique » lists what was ignored and applied.',
    ],
    known: [
      'The wait message reads « Régénération possible dans 599 » (seconds, no unit).',
      'In simple stock mode the tab « Ventes croisées » is missing, but its address still opens a broken screen.',
      '« Historique » lists stock advice only, never the cross-sell rules.',
    ],
    hand: ['Row 86 / PV-01 R8: does the REAL AI offer the related product, and when?'],
  },
  {
    name: 'Accueil, Statistiques and Rapports',
    menu: '« Accueil » · « ANALYSE » › « Statistiques » (Vue d\'ensemble, Commandes, Livraison, Produits, Conversations, Réponses IA, Agents, Canaux, Consommation) · « Rapports »',
    who: 'A', min: 60, auto: 'Numbers: 32 cases, 28 OK',
    what: 'The figures. Revenue counts counter sales plus DELIVERED orders, at the delivery date, in Algiers time. Every figure on the home page, the statistics tabs and the reports must equal what the orders, sales and cash say. Reports can be filtered by period, product, client, supplier, and exported.',
    test: [
      'Take a shop with a few known orders and calculate by hand: revenue, net, orders to confirm, cash collected, profit, stock value. Compare with each screen.',
      'Periods: today, 7 days, custom; an order delivered just after midnight falls on the right day.',
      'Open each statistics tab: no empty chart without a reason, no figure that contradicts another tab.',
      'Each report: filters by product, client, supplier; the filter names what is chosen, also after a reload; export Excel and CSV equal the screen.',
      'Home page: the tiles and alerts link to the right list with the right filter.',
    ],
    known: [
      '« Taux de livraison » above 100 % (233,3 %) when the shop delivers itself; « Livraison propre » and the delivery tab are wrong for the same reason (new, found 20/12).',
      'Row 87: the Client filter shows « 1 sélectionné » instead of the name.',
      'Row 85: suppliers stop at 100. Typing a full product name in the product picker may not find it; the SKU does.',
      'The CSV export has no totals line.',
    ],
    hand: ['The statistics tabs Conversations, Réponses IA, Agents, Canaux and Consommation were not checked against hand figures.'],
  },
  {
    name: 'Plan, crédits and paiement en ligne',
    menu: 'Paramètres › « Plan & facturation », « Crédits » · order page › « Lien de paiement »',
    who: 'B', min: 45, auto: 'Billing: 39 cases, 37 OK (fake payment gateway)',
    what: 'What the merchant pays Djaber, and how a customer can pay an order online. A plan (Free, Starter, Pro) sets limits: products, members, agents. AI answers use credits; packs add credits. An unpaid invoice triggers reminders and then limits. Separately, the shop can send a customer a payment link for an order (Chargily: CIB / Edahabia).',
    test: [
      'Buy a plan in TEST mode, see the invoice, change plan up and down, cancel.',
      'Reach each limit (products, members, agents): the refusal says the limit and where to upgrade.',
      'Buy a credit pack; use credits in the test chat; the counter goes down; at 0 the AI stops and says why.',
      'Unpaid invoice: banner, reminders, what is blocked, payment brings everything back.',
      'Order payment link: create it, send it in the conversation, pay it in test mode → order « payée », a cash entry, a notification. Failed and expired links; a new link.',
      'Refusals: order already paid, cancelled, total 0.',
    ],
    known: [
      'A payment made on a REPLACED link is lost: paid at the gateway, order still unpaid (found 20/12; to confirm with the real Chargily).',
      'Reminder title « 1900 DA » instead of « 1 900 DA ». Reminder e-mails have no body.',
      'No screen says whether Chargily is connected, in test mode or missing.',
      'After paying, the customer lands on the merchant login page, not a thank-you page.',
    ],
    hand: ['Real Chargily in test mode: the lost payment above, the page the customer sees, the return to the shop.'],
  },
  {
    name: 'Notifications and Aide',
    menu: '« Notifications » · Paramètres › Notifications · « Aide » (articles, contact, tickets)',
    who: 'A', min: 25, auto: 'Not covered as a module',
    what: 'What the platform tells the merchant (new order, low stock, payment received, product refused, unpaid invoice), in the app, by e-mail and on the phone, and where the merchant asks for help: help articles and support tickets answered by the Djaber team.',
    test: [
      'Trigger each event and check the notification: text, amount written « 12 500 DA », link opening the right screen.',
      'Switch a notification type off in Paramètres: it no longer arrives.',
      'Mark as read, mark all as read; the counter in the menu follows.',
      'Open a help article; search; send a ticket with a photo; answer it from the super admin; the merchant sees the answer.',
    ],
    known: ['The notification of a refused product carries no reason.'],
    hand: ['Whole module by hand.'],
  },
  {
    name: 'Super admin',
    menu: 'Admin area: Workspaces, Users, Moderation, Plans, Subscriptions, Credits, AI, Presets, CMS, Support, Audit, Health, Settings, Team, Reports',
    who: 'B', min: 60, auto: 'Moderation only: 35 cases, 29 OK',
    what: 'The Djaber team\'s own back office. It lists every shop and user, validates or refuses products (moderation queue « À vérifier »), manages plans, subscriptions and credits, the AI settings and presets, the public site texts, support tickets, the audit log and the platform health.',
    test: [
      'Moderation: approve, refuse with a reason, answer an appeal; the merchant sees each decision. Forbidden word and protected brand are caught.',
      'Workspaces: open a shop, read its plan, credits and activity; suspend and restore it.',
      'Plans and subscriptions: change a plan\'s price or limit, give a shop a plan or credits by hand; the shop sees it.',
      'Support: answer a ticket, use a canned reply, close it.',
      'Audit: each sensitive action above appears with who and when. Phone numbers and names are masked in the viewers.',
      'Health: queues, jobs and services show their state.',
      'A merchant account can open none of these pages.',
    ],
    known: [
      '« Rejetés » tab: wrong count and content (49 against 54 rows; it uses the 7-day figure).',
      'The list hides columns under 1536 px. « Message du modérateur » is the label of an automatic sentence.',
    ],
    hand: ['Everything except moderation: by hand. This is also the module to present to the client.'],
  },
  {
    name: 'Public pages, languages and screens',
    menu: 'Public site (home, pricing, features, help centre, legal) · tracking page · French / Arabic / English · phone, laptop, wide screen',
    who: 'A', min: 30, auto: 'Arabic amounts: 3 cases OK · page label at 4 widths: OK',
    what: 'What a visitor sees before signing up, what a customer sees without an account (tracking page, payment page), and how the whole app behaves in Arabic (right to left) and on a small screen.',
    test: [
      'Public site in the three languages: no missing text, no French left in Arabic; links and sign-up work.',
      'Arabic interface on five main screens: layout mirrored, amounts and phones still read left to right (« 14 000 »).',
      'On a phone and on a 1366 px laptop: orders, products, inbox, order page — nothing cut, no column that hides needed information.',
      'Tracking page of a courier parcel and of an own delivery.',
      'An address that does not exist shows the « not found » page; a lost connection shows the offline message.',
    ],
    known: ['Columns hidden under 1536 px: SOURCE (orders), IA and VALIDATION DJABER (products), some moderation columns.'],
    hand: ['PV-01 R6: reversed price in Messenger on the customer\'s phone — only a phone shows it.'],
  },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const total = (who) => modules.filter((m) => m.who === who).reduce((n, m) => n + m.min, 0);
const hm = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Djaber — test plan by module</title><style>
@page { size: A4; margin: 16mm 15mm 16mm 15mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 9.5pt; line-height: 1.36; color: #1a1d21; margin: 0; }
h1 { font-size: 22pt; margin: 0 0 2mm; letter-spacing: -0.2pt; }
h2 { font-size: 14pt; margin: 0 0 1.5mm; color: #0b3d91; }
h3 { font-size: 8.6pt; text-transform: uppercase; letter-spacing: 0.6pt; color: #5b6470; margin: 3mm 0 1mm; }
p { margin: 0 0 2mm; }
.sub { color: #5b6470; font-size: 10.5pt; margin-bottom: 6mm; }
.module { break-before: page; }
.head { border-bottom: 2px solid #0b3d91; padding-bottom: 2mm; margin-bottom: 3mm; display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; }
.num { font-size: 9pt; color: #5b6470; text-transform: uppercase; letter-spacing: 0.8pt; }
.tag { font-size: 8.6pt; white-space: nowrap; padding: 1mm 2.4mm; border-radius: 3mm; background: #e8eefb; color: #0b3d91; font-weight: 600; }
.menu { font-size: 9.2pt; color: #3c4450; background: #f4f6f9; padding: 1.8mm 2.6mm; border-radius: 1.5mm; margin-bottom: 2.5mm; }
table { border-collapse: collapse; width: 100%; }
td, th { border: 1px solid #cfd5dd; padding: 1.15mm 1.8mm; vertical-align: top; text-align: left; }
th { background: #f0f3f7; font-size: 8.8pt; }
.checks td:first-child { width: 7mm; text-align: center; color: #5b6470; }
.checks td:nth-child(3) { width: 14mm; }
.checks td:nth-child(4) { width: 40mm; }
.checks tr { break-inside: avoid; }
ul { margin: 0; padding-left: 4.5mm; }
li { margin-bottom: 0.8mm; }
.known { background: #fff7e6; border: 1px solid #f0d9a8; border-radius: 1.5mm; padding: 2mm 2.6mm; break-inside: avoid; }
.hand { background: #eaf6ee; border: 1px solid #b9dcc4; border-radius: 1.5mm; padding: 2mm 2.6mm; break-inside: avoid; }
.auto { font-size: 8.8pt; color: #5b6470; margin-top: 2.5mm; }
.rules li { margin-bottom: 1.2mm; }
.plan td:nth-child(1) { width: 7mm; text-align: center; }
.plan td:nth-child(3), .plan td:nth-child(4) { width: 17mm; text-align: center; white-space: nowrap; }
.plan td:nth-child(5) { width: 62mm; font-size: 8.8pt; color: #3c4450; }
.bug { font-family: Consolas, monospace; font-size: 9pt; background: #f4f6f9; padding: 2.5mm 3mm; border-radius: 1.5mm; white-space: pre-wrap; }
</style></head><body>

<h1>Djaber — test plan by module</h1>
<div class="sub">Manual test of 21/12/2026 · the owner and two developers · version online (main 59be2da) · existing functions only</div>

<h3>How to read this plan</h3>
<p>The platform is cut into ${modules.length} modules, in the order of the menu. Each module has one page:</p>
<ul>
<li><b>What it is</b> — the module explained in plain words, so anyone can judge whether a result is right.</li>
<li><b>What to test</b> — numbered checks. Tick OK or KO and write what you saw.</li>
<li><b>Already known</b> — defects already recorded. Do not report them again; do say if one has disappeared.</li>
<li><b>By hand first</b> — what the automatic test of 20/12 could not see (real AI model, real Messenger, real couriers, real payment). This is where tomorrow's time is worth the most.</li>
</ul>

<h3>Rules of the day</h3>
<ul class="rules">
<li><b>Test shops only.</b> Nothing is created, changed or deleted in the client's shops.</li>
<li><b>No real parcel by accident.</b> Keep « Envoi automatique au transporteur » OFF in the test shop. « Envoyer au transporteur » on a real courier account creates a real parcel: use it only when the test is about the real courier, and cancel the parcel after.</li>
<li><b>No real payment.</b> Payment tests use the gateway's test mode only.</li>
<li><b>No message to a real customer.</b> Use a test page and your own personal account as the customer.</li>
<li><b>Test, do not fix.</b> A defect is written down and the test goes on. Fixes start after the day's list is agreed.</li>
<li><b>One defect = one entry</b>, in the format below the table.</li>
</ul>

<h3>Who tests what</h3>
<p>Developer A takes the sales side (${hm(total('A'))}), developer B the AI and platform side (${hm(total('B'))}). The owner follows the modules marked in bold with each developer and decides what is a defect and what is a choice.</p>
<table class="plan"><tr><th>N°</th><th>Module</th><th>Who</th><th>Time</th><th>Automatic test of 20/12</th></tr>
${modules.map((m, i) => `<tr><td>${i + 1}</td><td>${[2, 6, 7, 12].includes(i) ? `<b>${esc(m.name)}</b>` : esc(m.name)}</td><td>Dev ${m.who}</td><td>${m.min} min</td><td>${esc(m.auto)}</td></tr>`).join('\n')}
</table>

<h3>How to write a defect</h3>
<div class="bug">Module · screen · role
Steps: 1 … 2 … 3 …
Expected: …
Seen: … (the exact text on the screen, between « »)
Proof: screenshot, order or product number, time</div>

${modules
  .map(
    (m, i) => `<section class="module">
<div class="head"><div><div class="num">Module ${i + 1} of ${modules.length}</div><h2>${esc(m.name)}</h2></div><div class="tag">Dev ${m.who} · ${m.min} min</div></div>
<div class="menu"><b>Where:</b> ${esc(m.menu)}</div>
<h3>What it is</h3>
<p>${esc(m.what)}</p>
<h3>What to test</h3>
<table class="checks"><tr><th>N°</th><th>Check</th><th>OK / KO</th><th>What you saw</th></tr>
${m.test.map((t, j) => `<tr><td>${i + 1}.${j + 1}</td><td>${esc(t)}</td><td></td><td></td></tr>`).join('\n')}
</table>
<h3>Already known — do not report again</h3>
<div class="known"><ul>${m.known.map((k) => `<li>${esc(k)}</li>`).join('')}</ul></div>
<h3>By hand first — not seen by the automatic test</h3>
<div class="hand"><ul>${m.hand.map((k) => `<li>${esc(k)}</li>`).join('')}</ul></div>
<div class="auto">Automatic test of 20/12: ${esc(m.auto)}.</div>
</section>`,
  )
  .join('\n')}
</body></html>`;

writeFileSync(resolve(OUT, 'PLAN-TEST-PAR-MODULE.html'), html, 'utf8');
console.log(`${modules.length} modules · ${modules.reduce((n, m) => n + m.test.length, 0)} checks · Dev A ${hm(total('A'))} · Dev B ${hm(total('B'))}`);
