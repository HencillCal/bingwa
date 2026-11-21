# Requirements

## Customers

Customers do not need accounts in the initial release. A customer can open a seller-specific URL, see seller information, browse database-driven categories, search and filter authorized packages, view quantity/validity/price, select a package, enter an M-Pesa paying number and receiving number, mark the receiving number as the paying number, review an order summary, initiate an STK Push, and observe payment, fulfilment, and transaction-reference states.

Phone numbers must follow Kenyan validation rules and be normalized to international format. The server must recalculate the current authorized seller-package price and must not trust browser-submitted price or product details. The application must never collect an M-Pesa PIN or store payment credentials in browser storage.

## Sellers

A seller has a secure account and isolated access to their own storefront, branding, contacts, store URL, products, categories, prices, availability, orders, transactions, fulfilment statuses, reports, earnings, commissions, permitted payment settings, settlements, and account details. Sellers must never access another seller’s private information by changing a URL or identifier.

## Administrators

A super-admin can manage sellers, seller approval/suspension/reactivation, global categories and catalogue, suppliers, commissions, platform settings, orders, M-Pesa transactions, failed orders, disputes, authorized refunds/reversals, settlements, audit logs, and system health. These operations require role-based authorization.

## Catalogue and multi-tenancy

Categories include configurable examples such as Data, Minutes, SMS, Mins, Tunukiwa, Tunukiwa Data, Monthly, and Pata More. Categories and products are database-driven. Global catalogue definitions are separate from seller-specific offers and prices. Seller-owned packages, orders, transactions, store settings, wallets and payout records are tenant-scoped.

## Order, payment and fulfilment state

Order states include CREATED, AWAITING_PAYMENT, PAID, FULFILLMENT_QUEUED, FULFILLMENT_PROCESSING, FULFILLED, FAILED, CANCELLED, REFUND_PENDING, REFUNDED and MANUAL_REVIEW. Payment states include INITIATED, PENDING, SUCCESS, FAILED, CANCELLED, UNKNOWN and RECONCILIATION_REQUIRED. Fulfilment states include NOT_STARTED, QUEUED, PROCESSING, SUBMITTED, SUCCESS, FAILED, UNKNOWN and MANUAL_REVIEW. These are separate fields and transitions.

## Payments

Daraja Lipa Na M-Pesa Online STK Push is the planned payment integration. Initiation is server-side. Consumer secrets and passkeys are private. An STK initiation response is never proof of payment. Callback payloads are stored securely for audit, associated with an existing payment attempt, checked for expected amount and identifiers, deduplicated, and reconciled when uncertain. Production collection and seller settlement models require appropriate merchant, business and regulatory authorization before activation.

## Fulfilment and suppliers

Fulfilment is separate from M-Pesa. Provider adapters must explicitly declare capabilities for product discovery, delivery submission, status, references, balances and notifications. Supplier product codes and provider references are stored separately. Delivery requests are logged, safe retries are idempotent, ambiguous deliveries are queried before resubmission, and duplicate delivery is prevented. A mock provider is allowed only in development and must be clearly labelled as mock.

## Security and operations

Required controls include secure authentication, role and tenant authorization, input validation, rate limiting, CSRF protection where applicable, secure cookies, protected secrets, audit logs, PII minimization, masked logs, HTTPS, webhook deduplication/reconciliation, SQL-injection protection, object-access protection, and privilege-escalation protection. Financial and order-changing operations preserve an audit trail. Kenyan Data Protection Act and ODPC obligations require a later legal/business review.

## Testing

Each phase includes appropriate tests. Planned coverage includes Kenyan phone normalization, money calculations, filtering, state transitions, validation, permissions, database persistence, seller/package/order/payment creation, callback deduplication, tenant isolation, provider behavior, mobile layout, empty catalogues, failed and delayed payment/fulfilment, and the end-to-end customer journey. Automated tests must never use real money.
