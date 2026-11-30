// The commerce pages against the server as it really answers.
//
// Each page is the real page, with the real portal API client underneath and
// only `fetch` replaced by the stand-in servers in e2e/standin (the ones the
// desk harness uses; e2e/standin/commerce.js answers these pages' routes in
// the server's shapes and with its refusals). Per page the cases check that
// real data renders (names, and money in its own currency), that a feed that
// failed is shown as a failure and never as a zero or an empty list, and
// that staff are not asked for what the server would refuse them.
//
// The cases live beside the harness, one file per page or pair of pages:
//   src/test/commerce/harness.jsx            mounts a page as owner / staff / admin
//   src/test/commerce/reservations.cases.jsx
//   src/test/commerce/orders.cases.jsx        Orders and OrderDetail
//   src/test/commerce/invoices.cases.jsx
//   src/test/commerce/products.cases.jsx
//   src/test/commerce/retail-reviews.cases.jsx  RetailInventory and Reviews

import { registerReservationsTests } from './commerce/reservations.cases';
import { registerOrdersTests } from './commerce/orders.cases';
import { registerInvoicesTests } from './commerce/invoices.cases';
import { registerProductsTests } from './commerce/products.cases';
import { registerRetailTests, registerReviewsTests } from './commerce/retail-reviews.cases';

registerReservationsTests();
registerOrdersTests();
registerInvoicesTests();
registerProductsTests();
registerRetailTests();
registerReviewsTests();
