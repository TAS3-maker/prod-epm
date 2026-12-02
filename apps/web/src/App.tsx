/// <reference types="vite/client" />

import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { SessionProvider, useSession } from "./lib/session";
import { Layout } from "./components/Layout";
import { AppSkeleton, Spinner } from "./components/ui";
import { AcceptInvite, Forgot, Login, Reset } from "./pages/Auth";
import { Dashboard } from "./pages/Dashboard";
import { Profile, TwoFactorCard } from "./pages/Profile";

const ActivityPage = lazy(() => import("./pages/Admin").then((module) => ({ default: module.ActivityPage })));
const MastersPage = lazy(() => import("./pages/Admin").then((module) => ({ default: module.MastersPage })));
const RolesPage = lazy(() => import("./pages/Admin").then((module) => ({ default: module.RolesPage })));
const OrgChart = lazy(() => import("./pages/OrgChart").then((module) => ({ default: module.OrgChart })));
const MySheet = lazy(() => import("./pages/Sheet").then((module) => ({ default: module.MySheet })));
const Approvals = lazy(() => import("./pages/Approvals").then((module) => ({ default: module.Approvals })));
const Leave = lazy(() => import("./pages/Leave").then((module) => ({ default: module.Leave })));
const LeadDetail = lazy(() => import("./pages/Leads").then((module) => ({ default: module.LeadDetail })));
const Leads = lazy(() => import("./pages/Leads").then((module) => ({ default: module.Leads })));
const ClientDetail = lazy(() => import("./pages/Clients").then((module) => ({ default: module.ClientDetail })));
const Clients = lazy(() => import("./pages/Clients").then((module) => ({ default: module.Clients })));
const ProjectDetail = lazy(() => import("./pages/Projects").then((module) => ({ default: module.ProjectDetail })));
const Projects = lazy(() => import("./pages/Projects").then((module) => ({ default: module.Projects })));
const NewProject = lazy(() => import("./pages/NewProject").then((module) => ({ default: module.NewProject })));
const InvoiceDetail = lazy(() => import("./pages/Invoices").then((module) => ({ default: module.InvoiceDetail })));
const Invoices = lazy(() => import("./pages/Invoices").then((module) => ({ default: module.Invoices })));
const NewInvoice = lazy(() => import("./pages/Invoices").then((module) => ({ default: module.NewInvoice })));
const ReadyToInvoice = lazy(() => import("./pages/ReadyToInvoice").then((module) => ({ default: module.ReadyToInvoice })));
const PendingPayments = lazy(() => import("./pages/Invoices").then((module) => ({ default: module.PendingPayments })));
const Performance = lazy(() => import("./pages/Insights").then((module) => ({ default: module.Performance })));
const Reports = lazy(() => import("./pages/Insights").then((module) => ({ default: module.Reports })));
const People = lazy(() => import("./pages/People").then((module) => ({ default: module.People })));
const EmployeeDetail = lazy(() => import("./pages/EmployeeDetail").then((module) => ({ default: module.EmployeeDetail })));
const Assignments = lazy(() => import("./pages/Assignments").then((module) => ({ default: module.Assignments })));
const Handover = lazy(() => import("./pages/Handover").then((module) => ({ default: module.Handover })));
const InboxPage = lazy(() => import("./pages/Inbox").then((module) => ({ default: module.InboxPage })));
const NotesPage = lazy(() => import("./pages/Notes").then((module) => ({ default: module.NotesPage })));
const SettingsPage = lazy(() => import("./pages/Settings").then((module) => ({ default: module.SettingsPage })));
const ConsoleApp = lazy(() => import("./console/Console").then((module) => ({ default: module.ConsoleApp })));
const AccessoriesPage = lazy(() => import("./pages/Workspace").then((module) => ({ default: module.AccessoriesPage })));
const CalendarPage = lazy(() => import("./pages/Workspace").then((module) => ({ default: module.CalendarPage })));
const StandupPage = lazy(() => import("./pages/Workspace").then((module) => ({ default: module.StandupPage })));
const Site = lazy(() => import("./site/Site").then((module) => ({ default: module.Site })));

/**
 * One React app serves every host:
 *   eszy.com, www.eszy.com, localhost -> marketing site
 *   admin.<domain>                    -> platform console
 *   anything else                     -> that company's panel
 */
const host = window.location.hostname;
const baseDomain = (import.meta.env.VITE_BASE_DOMAIN as string | undefined) ?? "eszy.com";
const isConsole = host.startsWith("admin.");
const isSite = host === "localhost" || host === "127.0.0.1" || host === baseDomain || host === `www.${baseDomain}`;

export function App({ openConsole = false }: { openConsole?: boolean }) {
  return (
    <Suspense fallback={<AppSkeleton />}>
      {isConsole || openConsole ? <ConsoleApp /> : <HostApp />}
    </Suspense>
  );
}

function HostApp() {
  if (isSite) return <Site />;
  return (
    <SessionProvider>
      <CompanyRoutes />
    </SessionProvider>
  );
}

function CompanyRoutes() {
  const { me, ready } = useSession();
  if (!ready) return <AppSkeleton />;
  if (!me) {
    return (
      <Routes>
        <Route path="/forgot" element={<Forgot />} />
        <Route path="/reset" element={<Reset />} />
        <Route path="/invite" element={<AcceptInvite />} />
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  if ((me.user as any).mustSetUpTwoFactor) {
    return <div className="mx-auto max-w-2xl p-6"><TwoFactorCard forced /></div>;
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="sheet" element={<MySheet />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="leave" element={<Leave />} />
        <Route path="leads" element={<Leads />} />
        <Route path="leads/:id" element={<LeadDetail />} />
        <Route path="clients" element={<Clients />} />
        <Route path="clients/:id" element={<ClientDetail />} />
        <Route path="projects" element={<Projects />} />
        <Route path="projects/new" element={<NewProject />} />
        <Route path="projects/:id" element={<ProjectDetail />} />
        <Route path="projects/:id/edit" element={<NewProject />} />
        <Route path="invoices" element={<Invoices />} />
        <Route path="billing/ready" element={<ReadyToInvoice />} />
        <Route path="invoices/new" element={<NewInvoice />} />
        <Route path="invoices/:id" element={<InvoiceDetail />} />
        <Route path="payments" element={<PendingPayments />} />
        <Route path="performance" element={<Performance />} />
        <Route path="rates" element={<Navigate to="/reports?tab=rates" replace />} />
        <Route path="reports" element={<Reports />} />
        <Route path="people" element={<People />} />
        <Route path="people/:id" element={<EmployeeDetail />} />
        <Route path="assignments" element={<Assignments />} />
        <Route path="handover" element={<Handover />} />
        <Route path="notes" element={<NotesPage />} />
        <Route path="inbox" element={<InboxPage />} />
        <Route path="settings/:tab?" element={<SettingsPage />} />
        <Route path="masters/:list?" element={<MastersPage />} />
        <Route path="roles" element={<RolesPage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="org" element={<OrgChart />} />
        <Route path="profile" element={<Profile />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="standup" element={<StandupPage />} />
        <Route path="accessories" element={<AccessoriesPage />} />
        <Route path="invite" element={<Navigate to="/" />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  );
}
