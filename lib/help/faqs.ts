export type FaqCategory =
  | "gettingStarted" | "shopping" | "delivery" | "payments" | "escrow"
  | "services" | "vendors" | "drivers" | "account" | "privacy";

export interface FaqEntry {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
}

const faqRows: readonly [FaqCategory, string, string][] = [
  ["gettingStarted", "What is Get It Now?", "Get It Now is a local marketplace for shopping, delivery and bookable services in supported areas."],
  ["gettingStarted", "Where does Get It Now operate?", "Availability depends on local vendor and courier coverage. Choose your town to see what is currently listed."],
  ["gettingStarted", "How do I choose my town?", "Use the town selector in the marketplace header. The selected area is saved in this browser."],
  ["gettingStarted", "Can I browse without an account?", "You can explore public listings. Sign in when a flow requires an account, such as placing or managing a booking."],
  ["gettingStarted", "How do I find a particular item?", "Use the marketplace search bar or open a category, then browse matching local listings."],
  ["gettingStarted", "Does the site work on a phone?", "Yes. The marketplace is designed for mobile screens and can be installed from supported browsers."],
  ["gettingStarted", "How do I install the app?", "Use the install prompt when it appears. On iPhone, use Safari's Share menu and choose Add to Home Screen."],
  ["gettingStarted", "Can I change the display language?", "Use the language selector to choose English, Sepedi, isiZulu, isiXhosa or Afrikaans."],
  ["gettingStarted", "Can I switch between light and dark themes?", "Use the theme control. Your preference is saved on this device."],
  ["gettingStarted", "How do I contact support?", "Message Get It Now on WhatsApp using the Contact support link, or use account chat when available."],

  ["shopping", "How do I place a shopping order?", "Choose items from local stores, review your cart and delivery quote, then complete checkout using an available digital payment method."],
  ["shopping", "Can one cart include products from different stores?", "The marketplace supports multi-store carts where the selected items and delivery route are eligible."],
  ["shopping", "How do I add an item to my cart?", "Open a store or product listing and use its add button. Review quantities in your cart before checkout."],
  ["shopping", "Can I change quantities before checkout?", "Yes. Update item quantities in the cart before submitting the order."],
  ["shopping", "Why is an item unavailable?", "The vendor may have paused the listing, run out of stock or closed for orders."],
  ["shopping", "Are listed prices final?", "The checkout quote shows the current item pricing and fees before you submit payment. Prices can change until the order is placed."],
  ["shopping", "Can I buy for somebody else?", "For service appointments, select the option to book for someone else and provide the recipient's name and South African phone number."],
  ["shopping", "Can I add delivery instructions?", "Use the available address, landmark and handover fields during checkout to guide the courier."],
  ["shopping", "Can I order alcohol?", "Alcohol listings may be available in supported areas. The checkout requires age confirmation and the courier may check valid identification at handoff."],
  ["shopping", "Can I order livestock or bulky goods?", "Some listings require a suitable vehicle class. Checkout availability depends on the item, route and courier capacity."],

  ["delivery", "How is my delivery fee calculated?", "The quote uses the selected route, vehicle tier and applicable delivery or extra-stop charges. Review the breakdown at checkout."],
  ["delivery", "Can I track my order?", "Open the order tracking link from your account or order confirmation when tracking is available."],
  ["delivery", "How long will delivery take?", "Delivery time depends on store preparation, route conditions and courier availability. Use the estimate shown for your order."],
  ["delivery", "Can an order use more than one courier vehicle?", "Vehicle assignment depends on the order's combined size, weight, route and available fleet tiers."],
  ["delivery", "Can I ask the courier to collect returnable empties?", "For eligible returnable items, choose the buyer-collection option at checkout and provide the requested collection details."],
  ["delivery", "What should I do if I entered the wrong address?", "Contact support as soon as possible. Changes may not be possible after the courier has started the delivery."],
  ["delivery", "What if the courier cannot find my address?", "Keep your phone available and provide clear landmarks or handover instructions in your order."],
  ["delivery", "Can I change my delivery time after ordering?", "Timing changes depend on preparation and dispatch status. Contact support promptly to ask about options."],
  ["delivery", "What happens if no courier is available?", "Dispatch depends on local fleet availability. Check your order status or contact support if it remains delayed."],
  ["delivery", "Can I collect an order myself?", "Collection is only available when the store listing or checkout explicitly offers it."],

  ["payments", "Which payment methods are supported?", "Checkout displays the digital payment options available for your order and account."],
  ["payments", "Can I pay cash on delivery?", "No. Get It Now checkout is digital-payment only; cash on delivery is not offered."],
  ["payments", "When will I see the total?", "Review the item subtotal, delivery and applicable service fees in the checkout quote before confirming."],
  ["payments", "Why did my payment fail?", "A payment can fail because of provider, bank, connection or verification issues. Follow the checkout message and check your bank before retrying."],
  ["payments", "What if I was charged but have no order confirmation?", "Do not submit repeated payments. Check your order history and contact support with the transaction details."],
  ["payments", "Can I pay with a bank card?", "Use the hosted card option shown in checkout. Get It Now does not ask you to enter card details into a custom form."],
  ["payments", "Can I use my Get It Now wallet?", "If your account has an available wallet balance, checkout will show whether it can be applied to that order."],
  ["payments", "Is Buy Now, Pay Later available?", "BNPL appears only when the order and account meet the eligibility requirements displayed at checkout."],
  ["payments", "Are delivery charges part of vendor commission?", "Delivery charges are handled separately from vendor commission calculations."],
  ["payments", "How do vendor payouts work?", "Vendor payout timing and fees depend on the vendor's configured payout arrangement. The vendor dashboard shows the available options."],

  ["escrow", "What is the 4-digit Escrow PIN?", "It is a handoff code used to confirm that an eligible order or service has been received or started."],
  ["escrow", "When should I give the delivery PIN?", "Only share the delivery PIN with the courier when your order has arrived and you are ready to accept it."],
  ["escrow", "Should I send my PIN in chat before delivery?", "No. Keep the PIN private until the correct handoff or service milestone."],
  ["escrow", "What if I cannot find my PIN?", "Sign in and open your order or booking details. If it is not shown, contact support before confirming handoff."],
  ["escrow", "What if the courier says my PIN is incorrect?", "Check the PIN in your order details and make sure you are using the code for the correct order. Ask support for help if it still fails."],
  ["escrow", "Does the PIN prove that I inspected every item?", "The PIN confirms a workflow milestone; check your items and report missing or damaged goods through support."],
  ["escrow", "Do service appointments also use PINs?", "Service bookings can provide separate start and completion PINs. Follow the milestone instructions shown in your booking."],
  ["escrow", "Can I share a PIN with another person?", "Only share it with the person completing the authorized handoff or appointment step on your behalf."],
  ["escrow", "What if an order arrives damaged?", "Document the issue and contact support promptly. Do not mark the order complete if you need help resolving the handoff."],
  ["escrow", "Can support ask me for my password or one-time code?", "Never share your password or sign-in verification code. Support does not need those credentials to investigate an order."],

  ["services", "What services can I book?", "Browse the services directory for available local providers, including salons, clinics, car care, laundry, tyres and trades."],
  ["services", "How do I find a service provider?", "Open Services, choose a category, then search or filter by area to see listed providers."],
  ["services", "How do I book an appointment?", "Choose a provider and service, select the requested date and time, add notes and submit the booking request."],
  ["services", "Does submitting a booking guarantee the appointment?", "A request is not a confirmed appointment until its status is updated by the provider or platform."],
  ["services", "Can I ask for a custom quote?", "If a service is marked as quote-based, submit a quote request and wait for the provider's proposed price."],
  ["services", "Can I book a service at home?", "Home visits are available only when the provider offers that service mode and covers your area."],
  ["services", "Can I book for another person?", "Yes. Turn on Book for someone else and enter the recipient's full name and South African phone number."],
  ["services", "What does the recipient phone number do?", "It helps the provider coordinate the appointment with the person who will receive the service."],
  ["services", "Where can I see my appointments?", "Open Services and choose My bookings, or sign in and follow the booking link in your account."],
  ["services", "How do I change or cancel an appointment?", "Contact the provider through the booking conversation and review any cancellation terms shown for the service."],

  ["vendors", "How do I register my store?", "Choose Register your store and complete the vendor onboarding form. Required information and documents are shown in the flow."],
  ["vendors", "Does it cost to list a store?", "The current onboarding offer is R0 per month for a basic listing. Other transaction or service terms may apply."],
  ["vendors", "How do I add products?", "After vendor access is approved, use the vendor dashboard's catalog tools to create and maintain listings."],
  ["vendors", "How do I add a service business?", "Register through vendor onboarding and choose the service-provider setup options that match your business."],
  ["vendors", "Why is my vendor account pending review?", "Some vendor details and KYC documents require review before account activation."],
  ["vendors", "What documents are needed for vendor verification?", "The onboarding page lists the current identity and bank-account documents required for your vendor type."],
  ["vendors", "Can I pause orders temporarily?", "Use the vendor dashboard's operational status controls if your account role permits it."],
  ["vendors", "How do I update opening hours or availability?", "Update the relevant store or service settings in the vendor dashboard."],
  ["vendors", "How do I respond to a service quote?", "Open your service booking queue, review the request and submit a quote using the provider controls."],
  ["vendors", "Where can I ask for vendor support?", "Use the support links in the footer or contact Get It Now on WhatsApp with your vendor account details."],

  ["drivers", "How do I apply to deliver?", "Choose the driver registration link and complete the onboarding steps, including the requested verification details."],
  ["drivers", "Which vehicle types can drivers register?", "Available vehicle classes are listed during driver onboarding and depend on the platform's current fleet rules."],
  ["drivers", "Why is driver verification required?", "Verification helps protect customers, vendors and couriers before dispatch access is enabled."],
  ["drivers", "Can I receive delivery offers while offline?", "No. You must be signed in and marked available to receive eligible dispatch offers."],
  ["drivers", "How are delivery offers assigned?", "Dispatch considers order requirements, eligible vehicle class, courier availability and operational rules."],
  ["drivers", "When are driver payouts made?", "Driver payouts are made every weekday. Bank processing and posting times may vary."],
  ["drivers", "Where can I see my courier earnings?", "Open the driver dashboard's earnings area to review available balance, ledger entries and payout requests."],
  ["drivers", "How do I update my bank details?", "Use the payout account form in the driver dashboard. Changes may require verification."],
  ["drivers", "What should I do after an accident or safety issue?", "Use the driver dashboard's incident or SOS tools where available and contact emergency services if someone is in immediate danger."],
  ["drivers", "Can I deliver alcohol?", "Only accept orders that your account, vehicle and applicable age-verification workflow allow."],

  ["account", "How do I create a buyer account?", "Choose Create account, select Buyer, and complete the requested name, email, password and profile details."],
  ["account", "Can I sign in without a password?", "Yes. Choose email-only verification to request a sign-in link using your email address."],
  ["account", "Why am I asked to verify my email?", "Email verification helps confirm control of the address and complete secure account access."],
  ["account", "How do I reset my password?", "Use the password recovery option on the sign-in form and follow the email instructions."],
  ["account", "How do I update my phone number?", "Edit your profile details in the account settings when the field is available."],
  ["account", "Can I save multiple delivery addresses?", "Yes. Signed-in buyers can manage saved addresses in the account area."],
  ["account", "Where can I see previous orders?", "Sign in and open your account's order history or use the order tracking link."],
  ["account", "How do I sign out of other sessions?", "Open account security settings and use the session controls if available."],
  ["account", "How do I delete my account?", "Use the account deletion or privacy request flow if available, or contact support to request assistance."],
  ["account", "Why was my account access restricted?", "Access can be limited for security, verification or policy reasons. Contact support for a review."],

  ["privacy", "How does Get It Now use my information?", "Information is used to provide marketplace, account, delivery, payment and support features, subject to applicable privacy requirements."],
  ["privacy", "Who can see my delivery address?", "Address details are shared only as needed to fulfill and support your order."],
  ["privacy", "Who can see my service booking details?", "The relevant provider receives the details needed to handle your appointment request."],
  ["privacy", "Are my identity documents public?", "No. Verification documents are intended for restricted onboarding and review workflows."],
  ["privacy", "Does Get It Now store my full payment card number?", "Card payments use hosted payment provider flows; do not send card details in chat or support messages."],
  ["privacy", "How do I report a suspicious message?", "Do not click suspicious links or share credentials. Report the message through the support contact."],
  ["privacy", "How can I request my personal information?", "Contact support or use the account privacy tools to request access to your information."],
  ["privacy", "How are notification permissions controlled?", "You can enable or dismiss browser prompts and change site notification permissions in your browser settings."],
  ["privacy", "Can I opt out of marketing messages?", "Manage available notification preferences in your account settings or contact support."],
  ["privacy", "Where can I read help and safety information?", "Use the FAQ categories on this page and contact support if you need help with a specific order or account."],
];

export const faqs: readonly FaqEntry[] = faqRows.map(([category, question, answer], index) => ({
  id: `faq-${String(index + 1).padStart(3, "0")}`,
  category,
  question,
  answer,
}));
