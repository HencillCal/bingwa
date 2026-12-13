import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

// Only the public landing page ships in the first bundle; every workspace screen
// is fetched when it is opened, which keeps the phone's WebView download small.
const AccountOrders = lazy(() => import("./pages/AccountOrders"));
const SellerOnboarding = lazy(() => import("./pages/SellerOnboarding"));
const AdminSellers = lazy(() => import("./pages/AdminSellers"));
const SellerDashboard = lazy(() => import("./pages/SellerDashboard"));
const SellerTill = lazy(() => import("./pages/SellerTill"));
const SellerPlans = lazy(() => import("./pages/SellerPlans"));
const SellerDevices = lazy(() => import("./pages/SellerDevices"));
const SellerShop = lazy(() => import("./pages/SellerShop"));
const SellerProfile = lazy(() => import("./pages/SellerProfile"));
const SellerOrders = lazy(() => import("./pages/SellerOrders"));
const SellerQr = lazy(() => import("./pages/SellerQr"));
const SellerSubscription = lazy(() => import("./pages/SellerSubscription"));
const SellerCustomers = lazy(() => import("./pages/SellerCustomers"));
const SellerScheduler = lazy(() => import("./pages/SellerScheduler"));
const SellerBulkSms = lazy(() => import("./pages/SellerBulkSms"));
const SellerMpesaInbox = lazy(() => import("./pages/SellerMpesaInbox"));
const SellerPermissions = lazy(() => import("./pages/SellerPermissions"));
const SellerAdvancedSetup = lazy(() => import("./pages/SellerAdvancedSetup"));
const SellerSupport = lazy(() => import("./pages/SellerSupport"));
const Login = lazy(() => import("./pages/Login"));
const Signup = lazy(() => import("./pages/Signup"));
const OrderStatus = lazy(() => import("./pages/OrderStatus"));
const PublicStorefront = lazy(() => import("./pages/PublicStorefront"));
const PrivacyPolicy = lazy(() => import("./pages/Legal").then(m => ({ default: m.PrivacyPolicy })));
const TermsOfService = lazy(() => import("./pages/Legal").then(m => ({ default: m.TermsOfService })));
const RefundPolicy = lazy(() => import("./pages/Legal").then(m => ({ default: m.RefundPolicy })));

function PageLoading() {
  return <div className="grid min-h-[60vh] place-items-center bg-[#f7f9f7]">
    <div className="flex flex-col items-center gap-3 text-sm font-semibold text-[#5d6d66]">
      <span className="size-8 animate-spin rounded-full border-[3px] border-[#cfe3d7] border-t-[#087e58]" />
      Loading…
    </div>
  </div>;
}

function Router() {
  // make sure to consider if you need authentication for certain routes
  return (
    <Suspense fallback={<PageLoading />}>
      <Switch>
        <Route path={"/"} component={Home} />
        <Route path={"/privacy"} component={PrivacyPolicy} />
        <Route path={"/terms"} component={TermsOfService} />
        <Route path={"/refund"} component={RefundPolicy} />
        <Route path={"/account/orders"} component={AccountOrders} />
        <Route path={"/seller"} component={SellerOnboarding} />
        <Route path={"/seller/dashboard"} component={SellerDashboard} />
        <Route path={"/seller/till"} component={SellerTill} />
        <Route path={"/seller/plans"} component={SellerPlans} />
        <Route path={"/seller/devices"} component={SellerDevices} />
        <Route path={"/seller/shop"} component={SellerShop} />
        <Route path={"/seller/profile"} component={SellerProfile} />
        <Route path={"/seller/orders"} component={SellerOrders} />
        <Route path={"/seller/qr"} component={SellerQr} />
        <Route path={"/seller/subscription"} component={SellerSubscription} />
        <Route path={"/seller/customers"} component={SellerCustomers} />
        <Route path={"/seller/scheduler"} component={SellerScheduler} />
        <Route path={"/seller/bulk-sms"} component={SellerBulkSms} />
        <Route path={"/seller/mpesa-messages"} component={SellerMpesaInbox} />
        <Route path={"/seller/permissions"} component={SellerPermissions} />
        <Route path={"/seller/advanced-setup"} component={SellerAdvancedSetup} />
        <Route path={"/seller/support"} component={SellerSupport} />
        <Route path={"/login"} component={Login} />
        <Route path={"/signup"} component={Signup} />
        <Route path={"/order/status"} component={OrderStatus} />
        <Route path={"/store/:slug"} component={PublicStorefront} />
        <Route path={"/admin"} component={AdminSellers} />
        <Route path={"/admin/sellers"} component={AdminSellers} />
        <Route path={"/404"} component={NotFound} />
        {/* Final fallback route */}
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across all your components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider
        defaultTheme="light"
        // switchable
      >
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
