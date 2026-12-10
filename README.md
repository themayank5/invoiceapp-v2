# InvoiceGen – offline GST invoice generator

A browser app for GST invoices, quotations, payments, purchases, expenses and stock. It works offline and can be installed
like a desktop app. **Your data stays on your own computer**, in CSV files in a folder you choose. Nothing is
uploaded anywhere.

Works in **Chrome or Edge** (they can read and write a folder on your computer; Firefox and Safari cannot).
The layout also fits phones: see "Using it on a phone" below.

## What it can do

- **Invoices and quotations** in five layouts (Classic, Modern, Minimal, Corporate, Elegant), with CGST/SGST/IGST,
  discounts (in % or ₹, always taken off before GST), round off, a UPI QR code, a Paid / Not paid / Draft stamp, and
  paper sizes from A4 to 58 mm receipts. Print, save as PDF or share.
- **Ship to** in one click: a dropdown beside "Shipping address" offers *Same as billing*, the customer's saved
  shipping addresses, or *Other address…*.
- **Your business**: several seller profiles, each with its own logo and **signature** (switching the seller switches
  both on the invoice), plus bank & UPI profiles and sets of terms.
- **Customers and items**, with wholesale prices, several contacts and shipping addresses per customer, stock tracking,
  and low-stock warnings. An invoice can never sell more than the stock you have.
- **Checks that catch mistakes**: GSTIN (with a link to verify it on the GST portal), HSN/SAC format (with a link to the
  official HSN/SAC search), phone numbers (letters cannot be typed) and email addresses.
- **View All Invoices** for saved invoices, drafts, quotations and credit notes, newest first.
- **Payments received**: record full or part payments (cash, UPI, bank, cheque, card) with the date and a reference.
  Each invoice shows Paid / Part paid / Not paid, the balance due, and an **Overdue** tag after its due date. A
  **Money Owed** card and filter show who still has to pay.
- **Customer statement**: every invoice, payment and credit note of a customer with a running balance, as a PDF to
  download or share on WhatsApp.
- **Credit notes** (`CN/26-27/001`) for goods returned or a wrong invoice: the stock comes back, and the money is
  refunded or kept as the customer's credit to use on a later invoice. A wrong invoice can also be **cancelled**
  (kept with a Cancelled stamp, never deleted) and restored.
- **Purchases**: suppliers, purchase bills that add stock and record the GST you paid (input tax credit), due dates
  and payments to suppliers (**You Owe**).
  - **Challans**: a supplier who delivers several times and bills at month end. Each delivery is entered as a challan
    (stock goes up at once, advances can be paid); at month end **Make final bill** turns the ticked challans into
    one bill. A **challan summary** and a **supplier statement** can be sent to the supplier as a PDF.
  - **Returns to a supplier** (debit notes, `DN/26-27/001`): stock goes down, the bill and the GST credit go down,
    and money already paid comes back as a refund, is taken off another bill, or stays owed to you until you
    **Record refund**.
- **Expenses**: rent, electricity, salaries, transport and other running costs, by category. An expense with a GST
  bill and the supplier's GSTIN counts as GST credit.
- **Bills without GST**: in Seller Info choose a **Tax type** for each seller: GST (the default), **No tax** (a plain bill or
  bill of supply), **Composition scheme** (a bill of supply that says "Composition taxable person, not eligible to collect
  tax on supplies"; needs a GSTIN; sales to another state are blocked) or **My own tax or fee** (for example a mandi fee, as a % per item). The title, columns and totals of
  the bill follow it; the GST reports and GSTR-1 stay for GST sellers. Units include Quintal, Crate, Bag and Bunch.
- **Invoice numbers per data folder**: each folder continues from its own last number (a new business starts at 001).
- **Reports**: sales by customer, item and month with a revenue chart; **Profit & loss** (sales − cost of the goods
  sold − expenses); **GST to pay** (GST collected − GST credit on purchases and expenses, month by month); GST by
  rate; profit by item; day book; party-wise totals; **Receivables** (who owes the most and how late).
- **GSTR-1 help** (Reports & GST → GST Return): the sales of a month or quarter arranged by return section (B2B, B2C large and
  small, credit notes, nil-rated, HSN summary, documents issued), with the problems to fix before filing. It downloads
  **CSV files for the GST Returns Offline Tool** (one per section, with steps) and an **Excel file for the
  accountant**. It does not file the return: import the files in the GST tool and upload from there. A **GSTR-3B** tab beside it
  is a check sheet for tables 3.1 and 3.2 (sales side only) to compare with what the portal shows. The rules to confirm with a
  chartered accountant are in `docs/CA-RULES-TO-CONFIRM.txt`. Every report
  downloads as CSV, Excel or PDF.
- **Trash**: deleted invoices, customers and items stay for 30 days. Undo right after deleting, or **Restore all**
  later. Items return to their original position.
- **Backup & Restore**, one page in the order a user thinks:
  - a note at the top that GST law needs records kept for **72 months** (6 years);
  - **Back up your data**: one ZIP of all your data, with a status (*Up to date*, *Backup due*, *No backup yet*) and an optional
    **password lock** (a `.igbackup` file that only this app opens; a forgotten password cannot be recovered);
  - **Automatic copy to another folder** (a pen drive, an external disk, or a OneDrive / Google Drive folder you choose once):
    an On / Off switch (off by default), **Normal copies** (no password) or **Locked copies** (the password is typed once each
    time the app is opened, through a quiet notice, never a pop-up), every day, 3, 7, 15 or 30 days, the newest 5, 10 or 20 kept;
    copies are saved only while the app is open;
  - a **Backup reminder** (hidden while automatic backup is on, when it works as a quiet 7-day safety net);
  - **Restore** (safety copy first, put back if anything fails) and **Look inside a locked backup** (turns a `.igbackup` file
    into a plain ZIP to see its CSV files, without restoring).
- **E-way bill help**: a notice on a goods invoice above the limit, an **E-way Bills** tab beside Saved Invoices in View All
  Invoices (which invoices need one, which are ready, which are done), a window with the details the portal asks for (copy them,
  or download the portal's bulk-upload JSON file), and a place to keep the e-way bill number, which prints on the invoice.
  The bill itself is still made on the government portal.
- **HSN code list with GST rates**: type in the HSN/SAC field of the item form and a list of the GST portal's official codes (21,933 goods and 681 service codes) drops down with each code's rate from the official rate chart (as amended up to 31 March 2026); pick one to fill the HSN and GST %. When a code has more than one rate (loose and packed rice), the list shows the chart's rows to choose from. Suggestions only, with the date shown.
- **English and Hindi**.

## Install and start

1. Open the app's web address (see "Host it on GitHub Pages" below) in Chrome or Edge.
2. Click **Install app** (top right of the app, or the install icon in the address bar).
3. Start it from the desktop icon or the Start menu. After the first visit it also starts with no internet.

## Set up your data folder (first time only)

On the first visit a **welcome window** opens with two choices. You can close it (✕ or Esc) to look around first; the
**Welcome** bar on the Generate Invoice page opens it again. Nothing can be saved until a data folder is connected.

**Set up my business** (recommended)

1. **Create your data folder.** Press **Choose location**, go to Documents or Desktop, press **New folder**, name it
   (for example `InvoiceGen Data`), open it and press **Select Folder**. Allow the browser to edit it.
   The browser does not allow Desktop, Documents or Downloads themselves, only a folder inside them.
   An empty folder is used as it is; a folder with other files gets an `InvoiceGen Data` folder inside it.
   The app creates its data files there: `customers.csv`, `items.csv`, `seller.csv`, `bank.csv`, `terms.csv` and
   `invoices.csv` (invoices, quotations and credit notes), plus `payments.csv`, `suppliers.csv`, `purchases.csv`,
   `supplies.csv` (challans) and `expenses.csv`. A folder from an older version simply gets the missing files.
2. **Your business** – name, address, state, GSTIN and logo.
3. **Payment details** – bank, UPI and terms (can be skipped).

Already have a data folder (a new browser or computer)? Choose **I already have a data folder** at the bottom of the
welcome window. After the first visit the app remembers the folder and reconnects by itself.

### Not sure what to add? Try the sample data

Choose **Try it with sample data**. The window explains the steps:

1. **Download** the sample folder (`sample-data/InvoiceGen-sample-data.zip`, also offered on the guide page and in
   **Backup & Restore**).
2. **Unzip** it (right-click → Extract All).
3. Press **Connect sample folder** and choose the unzipped `InvoiceGen-sample-data` folder.

The sample folder holds made-up data so every feature has something to show:

- 5 customers and 21 items (some on low stock, one with no purchase price), including six vegetable and fruit items in
  Quintal, Kg, Crate and Bunch that carry a made-up fee %
- a sample business, **Sunrise Traders**, with a logo, a signature, bank and UPI details, and terms, and 7 more sellers
  on every tax type: Ocean Mart (GST); Green Valley Foods ("Market fee"), Metro Supplies ("Handling fee") and **Sabji Mandi
  Traders** ("Mandi fee") on their own fee (none of them has a GSTIN: a seller with a GSTIN must charge GST); Lotus Enterprises (BILL OF SUPPLY, has a GSTIN) and **Fresh Fruit Cart** (CASH MEMO) with no
  tax; **Bharat Kirana Store** (Lucknow) is on the composition scheme. Press **Use** on a seller in Seller Info to see the invoice, the items and the reports change
- 8 saved invoices (5 with GST, one own-tax bill, one no-tax bill, one composition bill of supply), 2 quotations and 2 drafts dated June to November 2026, plus examples of corrections: a credit note, a debit note, a credit note that was cancelled and a duplicate invoice that was cancelled
  (choose **All time** in Reports), with Paid and Not paid stamps, CGST/SGST and IGST, a discount and a round-off, and the
  payments received (one invoice part paid)
- 6 suppliers and 7 purchase bills (one part paid and overdue, one not paid), and 5 challans from Bright Electricals:
  October's two are in final bill BE/3290, November's three are not billed yet (one has an advance paid)
- 20 expenses (phone, electricity, repairs, transport and more), so Profit & loss and the estimated GST position have figures; one of them (a staff lunch) is marked "Credit not allowed" (section 17(5))
- GST rates as in force since 22 September 2025 (5%, 18%, 40%; no 12% or 28%) and HSN codes from the official list

An older sample folder does not have the newer files (purchases, challans, expenses). Download the sample again to see
them.

While it is connected a yellow bar says so. Its only button is **Disconnect sample data**: the app lets go of the
folder (nothing in it is deleted) and the welcome window opens again, ready for **Set up my business** in a new,
empty folder. The sample data is never mixed into your own folder, and the app refuses the sample folder as the
place for your real data. It recognises the sample folder by its `README.txt`.

Back this folder up regularly (the app also has **Backup & Restore**). It is your only copy of your invoices.
Each person who uses the app has their own folder; nothing is shared between users.

## Everyday use

### Adding and editing

On **Seller Info**, **Bank & UPI**, **Terms & Conditions**, **Customer Details** and **Item Details**, the list is the
page. A **+ Add …** button at the right end of the list's toolbar opens a drawer from the right; **Edit** on a row opens
the same kind of drawer with that record filled in. Fields sit two to a line. The **CSV import** for that list is inside
the Add drawer (*Show CSV import*): choose a CSV file or drop it on the box.

Pictures (logo, signature) have an **Upload** button with a preview; once one is set, **Replace** and **Remove**.

Each seller profile has its own **signature** and **name shown below it** (leave the name empty to use the business
name). They are saved with the seller in `seller.csv`; the picture is stored in the folder's `images/`. Choosing
**Use** on a seller puts that seller's signature on the invoice. A folder from before this change gets the signature
that was in use attached to its active seller the first time it is connected.

### The item list

Each item shows its **HSN/SAC under the name**, and the **margin under both the retail and the wholesale price** (each
worked out on its own price: (price − purchase price) ÷ price). The stock shows **Low**, **Very low** or **Out** under
the number. Sort by name, cost, retail, wholesale, stock, GST, quantity sold, revenue or last sold; the filters find
missing or invalid HSN codes, old GST rates, low stock and items not sold in 90 days.

### Checks that help you avoid mistakes

- **GSTIN**: the app checks the format, the state code and the last (check) character. A GSTIN that may be wrong shows
  **May be wrong** (hover for the reason) and **Verify ↗**, which copies the GSTIN and opens the GST portal's
  *Search Taxpayer* page to paste it into. The app cannot look up registrations itself.
- **HSN/SAC**: must be numbers only, 4, 6 or 8 digits. If you say last financial year's turnover was above ₹5 crore (asked at setup, also on the GST Return page), it must be 6 or 8 digits, and an invoice with a shorter code is not saved. A hint under the box says whether the format is right, with
  **Check on GST portal ↗** (the official HSN/SAC search). Flagged items in the list have a **Check ↗** link.
- **Phone numbers**: only digits, spaces, `-`, brackets and one leading `+` can be typed. An Indian number must come to
  10 digits (`+91` or a leading `0` may be added; a landline with its STD code is fine); a number with another country
  code needs 8 to 15 digits.
- **Email addresses**: must look like `name@example.com`.

These checks run in every form that has such a box (seller, customer, the invoice's customer drawer, the welcome
window and the setup wizard): a red note appears under a wrong box, and saving explains what to fix. Links to the GST
portal open in the browser, also from the installed app, and need internet.

### Payments, statements and credit notes

- **Record a payment**: in View All Invoices, click the payment badge or **+ Record payment** on an invoice. Several
  part payments can be recorded; each can be deleted if it was entered by mistake.
- **Due dates**: an invoice with a due date shows **Due in N days** shortly before it and **Overdue · N days** after it.
- **Statement**: in Customer Details, **Statement** on a customer opens their account for any period (this month, this
  financial year, a custom range…) with **Download PDF** and **Share PDF**.
- **Credit note**: in the saved invoice's window (or **+ Credit note** on the Credit notes tab), **Credit note** lists the invoice's items; choose what came back or what is
  being taken off. Returned goods go back into stock. If the invoice was already paid, refund the money or keep it as
  the customer's credit. On the customer's next invoice the Generate Invoice page offers **Use it on this invoice**
  (ticked by default), which takes the credit off what they pay.
- **Cancel an invoice** that should not have been issued: its stock comes back and it is kept with a **Cancelled**
  stamp. It can be restored.

### Purchases and suppliers

- **Suppliers**: the businesses you buy from (name, GSTIN, phone, address), with a CSV import.
- **Purchase Bills**, three tabs:
  - **Bills**: every bill. **+ Bill (billed now)** is for goods that came with the supplier's bill: stock goes up and
    the GST paid is recorded. **+ Pay** records payments; **Return** records goods sent back (a debit note).
  - **Not billed (challans)**: deliveries waiting for the month's final bill. **+ Challan (bill later)** is for goods
    that came with a challan.
  - **Items bought**: what you bought, from whom, how much and at what price.
- **Click a supplier's name** to open their drawer: final bills, each challan with its items, payments, and
  **Make final bill**. The challan and bill numbers are filled in with the next number of the supplier's series, and
  can be typed over with the number on their paper.
- A bill line for an item that is not in Item Details offers **+ Add as a new item**.

### Expenses

On **Expenses** (in the **Purchases & Expenses** menu, with Purchase Bills and Suppliers), **+ Add expense** records the date, category, amount paid, who was paid
and how. Tick **I have a GST bill** for a bill with GST: the app works out the GST inside the amount, and with the
supplier's GSTIN it counts as GST credit. The **Spending by category** cards show where the money went; click one to see only its expenses, or **All** for
everything.

### Invoice numbers

Numbers follow the financial year (`INV/26-27/001`, quotations `QTN/26-27/001`, credit notes `CN/26-27/001`, debit
notes to suppliers `DN/26-27/001`). Each data folder keeps its own
counter, in its `app-settings.json`: the sample data continues after its own invoices, a new business starts at 001,
and an existing folder continues from its next number. A number is never handed out twice, even after an invoice is
deleted.

## Using it on a phone or tablet

Open the app address in Chrome. The invoice page is rebuilt for a small screen:

- Invoice settings (price mode, copies, paper, quotation) fold into one bar.
- Each item is a card with the item, quantity, rate and total; **Details** opens HSN/SAC, value, GST % and tax.
- The seller and customer cards show everything, with buttons for **Invoice details** and **Shipping address**.
- A total bar stays at the bottom of the screen.
- Lists (customers, items, invoices, Trash) become cards, and the saved-invoice preview shrinks to fit (pinch to zoom).

A phone browser cannot pick a data folder yet, so phones are best for looking at the app. Real data on a phone would
need the browser-storage and Google Drive sync features that are planned, not built.

In the **installed app** (which has no browser toolbar) a **↻ Refresh** button sits in the top bar (in the side menu on
a phone) and reloads the app with the newest version.

## Host it on GitHub Pages

1. Push this project to a GitHub repository (the `.gitignore` keeps the `csv/` data folder out).
2. On GitHub open **Settings → Pages**, set **Source** to *Deploy from a branch*, branch **main**, folder **/ (root)**, and save.
3. After a minute the app is at `https://<your-username>.github.io/<repository-name>/`.

To update the app later, push your changes. The app checks for a new version every time it starts with internet
(it never uses a stored copy of `sw.js`), so the installed app and the browser pick it up on their next start; the
**↻ Refresh** button gets it at once. If one browser keeps showing an old version, clear that site's data in the
browser's settings (the data folder on your computer is not touched) and open the app again.

## Run it locally instead (no GitHub)

From this folder run `python -m http.server 8080` and open `http://localhost:8080`. A service worker (offline start)
and installation only work from `https://` or `http://localhost`, not from a double-clicked `app.html`.

## What is in the project

The project root is what GitHub Pages publishes. Keep these paths as they are: the installed app and its offline copy
look for them by name.

**Live: published with the app**

- `index.html`, `landing.css`, `landing.js` – the guide page (English and Hindi) that opens first
- `app.html`, `app.js`, `style.css`, `i18n.js`, `folder-data.js`, `backup-crypto.js` (password lock for backups), `auto-backup.js` (automatic copy to a second folder), `eway.js` (e-way bill help) – the app itself
- `payments.js` (payments received), `statement.js` (customer statement and the PDF view), `creditnotes.js` (credit
  notes and cancelled invoices), `purchases.js` (suppliers, purchase bills, challans, debit notes),
  `expenses.js` (expenses) – parts of the app, loaded by `app.html`
- `sample-data/` – the downloadable sample data folder (zip), offered in the welcome window, on the guide page and in
  Backup & Restore
- `lib/`, `fonts/`, `img/` – libraries, fonts and pictures, bundled so nothing loads from the internet
- `manifest.webmanifest`, `sw.js`, `icons/` – installable app and offline start

**In the repository, not used by the app**

- `README.md` – this file
- `docs/FEATURES.md` – what the app does, in detail
- `docs/features-summary.txt` – a short list of the features
- `docs/TEST-REPORT.md` – test results and known bugs
- `tools/landing-css/` – how to rebuild the guide page stylesheet (Tailwind + daisyUI)

**Local only: never uploaded** (listed in `.gitignore`)

- `csv/` – your own data folder for everyday testing (connect it with **Connect Database**)
- `local/` – anything else for testing on this computer, for example `local/test-data/` (a sample-data folder)
- `.claude/` – editor tool settings

Connect the app to `csv/` or a folder under `local/`, never to the project root itself, or the app writes its data
files and pictures next to the app's own files.
