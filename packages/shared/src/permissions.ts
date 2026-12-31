/** Every permission a role can hold. The Permissions tab in company settings lists these. */
export const PERMISSIONS = {
  "dashboard.view": "See the dashboard",
  "dashboard.revenue": "Dashboard: revenue widget (invoiced, collected, top clients)",
  "dashboard.projects": "Dashboard: projects widget (active, new, finished, by stage)",
  "dashboard.clients": "Dashboard: clients widget (new clients, busiest clients)",
  "dashboard.leads": "Dashboard: leads widget (new, converted, lost, by source)",
  "dashboard.people": "Dashboard: employees widget (headcount, joiners, leavers)",
  "users.view": "See people in the company",
  "users.manage": "Invite, edit and disable people",
  "roles.view": "See roles and who has which access",
  "roles.manage": "Edit roles and permissions",
  "teams.manage": "Create teams and set Team Leads",
  "settings.manage": "Change company settings",
  "masters.manage": "Manage masters: work types, sources, accounts, communication types and stages",
  "subscription.manage": "Manage the eszy plan and payment",
  "leads.view_all": "See every lead",
  "leads.contacts": "See phone numbers and emails on leads (the person who brought a lead and its caller always do)",
  "leads.create": "Create leads",
  "leads.assign": "Assign callers to any lead",
  "leads.manage": "Edit or delete any lead",
  "clients.view": "See clients",
  "clients.manage": "Create and edit clients",
  "clients.am_per_project": "Account manager is chosen per project, not on the whole client (set on the Account Manager role)",
  "projects.view_all": "See every project",
  "projects.manage": "Create and edit projects, members and status",
  "projects.billing": "Set up project billing and add extra hours",
  "projects.assign": "Assign Project Managers and Team Leads to projects",
  "tasks.manage": "Create and edit tasks",
  "time.own": "Fill in own daily sheet (only people who log hours: employees, or anyone given it on their access)",
  "time.approve_team": "Approve sheets of own team",
  "time.approve_all": "Approve any sheet",
  "leave.request": "Request leave and WFH",
  "leave.approve_team": "Approve leave and WFH for own team",
  "leave.manage": "Manage leave types, credits, holidays and working days",
  "invoices.view": "See invoices",
  "invoices.manage": "Create, edit and cancel invoices",
  "payments.record": "Record payments on invoices",
  "refunds.manage": "Refund invoices",
  "money.view": "See amounts, rates, revenue and costs",
  "expenses.manage": "Record internal costs and expenses",
  "reports.view": "See reports",
  "performance.view": "See everyone's performance",
  "performance.view_team": "See own team's performance",
  "import_export": "Import and export CSV data",
  "audit.view": "See the change history",
  "assets.manage": "Manage accessories and who has them",
  "events.manage": "Add and edit calendar events",
  "calendar.leave_all": "See everyone's leave and WFH on the calendar (without it, only their own)",
  "standup.view_all": "See everyone's standups",
} as const;

export type Permission = keyof typeof PERMISSIONS;

/** A longer, plain-English description of what each permission actually lets a role do — shown under its label on the Roles page. */
export const PERMISSION_INFO: Record<Permission, string> = {
  "dashboard.view": "Opens the Home dashboard. Without it, the person lands on their own work instead of the company overview.",
  "dashboard.revenue": "Adds the revenue tile to the dashboard: invoiced, collected (net of refunds), amount owed and top clients for the period.",
  "dashboard.projects": "Adds the projects tile: active, new and finished counts, plus a breakdown by stage.",
  "dashboard.clients": "Adds the clients tile: new clients and the busiest clients for the period.",
  "dashboard.leads": "Adds the leads tile: new, converted and lost leads, and a split by source.",
  "dashboard.people": "Adds the employees tile: headcount, joiners and leavers.",
  "users.view": "See the People directory and open anyone's profile. Needed to reach most People pages.",
  "users.manage": "Invite new people, edit their profiles, and deactivate or re-activate accounts.",
  "roles.view": "Open Roles & permissions read-only: see each role and who holds it, without changing anything.",
  "roles.manage": "Create and edit roles, their permissions and their menu visibility (this page).",
  "teams.manage": "Create and rename teams, and set each team's Team Lead and reporting manager.",
  "settings.manage": "Change company-wide settings: company profile, branding, working days, timesheet rules and similar.",
  "masters.manage": "Edit the shared lists (masters): work types, project stages, onboarding sources, source accounts, communication types, lost reasons and payment methods.",
  "subscription.manage": "See and change the eszy plan, seats and billing for the company account itself.",
  "leads.view_all": "See every lead in the pipeline, not only the ones they brought or were assigned.",
  "leads.contacts": "Reveal phone numbers and emails on leads. The person who brought a lead and its assigned caller always see them.",
  "leads.create": "Add new leads to the pipeline.",
  "leads.assign": "Assign or reassign the caller on any lead.",
  "leads.manage": "Edit or delete any lead, including ones they didn't create.",
  "clients.view": "See the client list and client profiles.",
  "clients.manage": "Create clients and edit their details.",
  "clients.am_per_project": "Switch this role's Account Manager scope to per-project (chosen on each project) instead of owning the whole client. Only meaningful on an Account Manager-style role.",
  "projects.view_all": "See every project. Turn this off and the person sees only the projects they're on (as PM, Team Lead or member).",
  "projects.manage": "Create and edit projects: details, members, stage and status.",
  "projects.billing": "Set up a project's billing (rates, caps, cycle) and add extra authorised hours.",
  "projects.assign": "Assign Project Managers and Team Leads to projects, and hand work over between people.",
  "tasks.manage": "Create, edit and assign tasks on the projects they can see.",
  "time.own": "Fill in and submit their own daily timesheet. Give it to anyone who logs hours.",
  "time.approve_team": "Review and approve or return the timesheets of the teams they lead.",
  "time.approve_all": "Review and approve or return anyone's timesheet, across all teams.",
  "leave.request": "Request leave and work-from-home for themselves.",
  "leave.approve_team": "Approve or decline leave and WFH for the teams they lead.",
  "leave.manage": "Manage leave company-wide (leave types, credits, holidays, working days) and see Leave reporting.",
  "invoices.view": "See invoices and their status.",
  "invoices.manage": "Create, edit, send and cancel invoices.",
  "payments.record": "Record payments received against invoices.",
  "refunds.manage": "Issue refunds on invoices.",
  "money.view": "See money figures everywhere: amounts, rates, revenue and costs, plus the billing reports (Money owed, Rates and profit).",
  "expenses.manage": "Record internal costs and expenses against projects.",
  "reports.view": "Open the work reports: Teams, Sheets, Timesheets, Attendance and Unfilled sheets.",
  "performance.view": "See everyone's performance scores.",
  "performance.view_team": "See performance only for the teams they lead.",
  "import_export": "Import data from CSV and export lists and reports to CSV.",
  "audit.view": "Open the change history / activity log.",
  "assets.manage": "Manage accessories (laptops, phones and so on) and who they're assigned to.",
  "events.manage": "Add and edit company calendar events.",
  "calendar.leave_all": "On the Calendar, show the whole company's approved leave and work-from-home. Without this, the person sees only their own leave and WFH there (holidays, events and birthdays still show).",
  "standup.view_all": "See everyone's daily standups, not only their own team's.",
};
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];
/**
 * Only people who log hours fill a daily sheet: the Employee role, or anyone switched on under their access
 * ("Fills a daily timesheet"). Admins, PMs, TLs, sales, HR and billing don't, so they never count as unfilled.
 */
// "clients.am_per_project" is a mode flag that lives on the Account Manager role, not a capability, so Admin/owner don't carry it.
export const ADMIN_PERMISSIONS = ALL_PERMISSIONS.filter((p) => p !== "time.own" && p !== "clients.am_per_project");

/** Default roles created for every new company. Companies can rename or change them. */
export const DEFAULT_ROLES: { key: string; name: string; permissions: Permission[] }[] = [
  { key: "admin", name: "Admin", permissions: ADMIN_PERMISSIONS },
  {
    key: "billing_manager",
    name: "Billing Manager",
    permissions: ["dashboard.revenue", "dashboard.projects", "dashboard.clients", 
      "dashboard.view", "users.view", "clients.view", "clients.manage", "projects.view_all", "projects.billing", "projects.assign",
      "invoices.view", "invoices.manage", "payments.record", "refunds.manage", "money.view", "expenses.manage",
      "reports.view", "performance.view", "import_export", "leave.request", "calendar.leave_all",
    ],
  },
  {
    // The same work as a Billing Manager, but only for the clients, projects, teams or departments they are given.
    key: "account_manager",
    name: "Account Manager",
    permissions: ["dashboard.revenue", "dashboard.projects", "dashboard.clients",
      "dashboard.view", "users.view", "clients.view", "clients.manage", "projects.view_all", "projects.billing", "projects.assign",
      "invoices.view", "invoices.manage", "payments.record", "refunds.manage", "money.view", "expenses.manage",
      "reports.view", "performance.view", "import_export", "leave.request", "calendar.leave_all",
    ],
  },
  {
    key: "sales_tl",
    name: "Sales TL",
    permissions: ["dashboard.leads", "dashboard.clients", "dashboard.projects", 
      "dashboard.view", "users.view", "leads.view_all", "leads.contacts", "leads.create", "leads.assign", "leads.manage",
      "clients.view", "clients.manage", "projects.view_all", "projects.manage", "projects.assign", "leave.request", "calendar.leave_all",
    ],
  },
  { key: "sales", name: "Salesperson", permissions: ["dashboard.view", "leads.create", "leads.contacts", "clients.view", "clients.manage", "projects.manage", "leave.request", "calendar.leave_all"] },
  {
    key: "project_manager",
    name: "Project Manager",
    permissions: ["dashboard.projects", "dashboard.clients", "dashboard.view", "clients.view", "projects.view_all", "projects.manage", "tasks.manage", "leave.request", "calendar.leave_all"],
  },
  {
    key: "team_lead",
    name: "Team Lead",
    permissions: ["dashboard.view", "time.approve_team", "leave.approve_team", "performance.view_team", "tasks.manage", "leave.request", "calendar.leave_all"],
  },
  {
    key: "reporting_manager",
    name: "Reporting Manager",
    permissions: ["dashboard.view", "time.approve_team", "leave.approve_team", "performance.view_team", "leave.request", "calendar.leave_all"],
  },
  { key: "hr", name: "HR", permissions: ["dashboard.people", "dashboard.view", "users.view", "users.manage", "teams.manage", "roles.view", "leave.manage", "leave.request", "assets.manage", "events.manage", "standup.view_all", "calendar.leave_all"] },
  { key: "employee", name: "Employee", permissions: ["dashboard.view", "time.own", "leave.request", "calendar.leave_all"] },
];

/** Features a plan can switch on. */
export const FEATURES = {
  people_time: "People and Time",
  projects_billing: "Projects and Billing",
  sales_crm: "Sales CRM",
  performance_rates: "Performance and Rates",
} as const;
export type Feature = keyof typeof FEATURES;

/**
 * Per-person access, shown as Hidden / View / Edit for each module. A person's roles give the starting point;
 * an override for a module replaces what the roles give for that module only.
 */
export type Access = "hidden" | "view" | "edit";
export type AccessModule = { key: string; group: string; label: string; info: string; view: Permission[]; edit: Permission[] };
export const ACCESS_MODULES: AccessModule[] = [
  { key: "dashboard", group: "Overview", label: "Dashboard", info: "The home page with money, hours and charts.", view: ["dashboard.view"], edit: [] },
  { key: "dash_revenue", group: "Dashboard widgets", label: "Revenue", info: "Invoiced, collected and owed in the chosen dates, and the top clients by revenue.", view: ["dashboard.revenue"], edit: [] },
  { key: "dash_projects", group: "Dashboard widgets", label: "Projects", info: "Active, new, finished and on-hold projects, and the newest projects.", view: ["dashboard.projects"], edit: [] },
  { key: "dash_clients", group: "Dashboard widgets", label: "Clients", info: "New clients in the chosen dates and the clients with the most hours.", view: ["dashboard.clients"], edit: [] },
  { key: "dash_leads", group: "Dashboard widgets", label: "Leads", info: "New, converted and lost leads, conversion rate and where leads come from.", view: ["dashboard.leads"], edit: [] },
  { key: "dash_people", group: "Dashboard widgets", label: "Employees", info: "Headcount, who joined and who left, and people per department.", view: ["dashboard.people"], edit: [] },
  { key: "employees", group: "People", label: "Employee management", info: "View: see everyone's profile. Edit: add, edit and disable people.", view: ["users.view"], edit: ["users.manage"] },
  { key: "teams", group: "People", label: "Departments and teams", info: "Create teams and departments and set Team Leads.", view: [], edit: ["teams.manage"] },
  { key: "roles", group: "People", label: "Roles and permissions", info: "View: see roles and who has which access. Edit: change roles and other people's access.", view: ["roles.view"], edit: ["roles.manage"] },
  { key: "leads", group: "Sales", label: "Leads", info: "View: every lead. Edit: create, assign and edit any lead.", view: ["leads.view_all"], edit: ["leads.create", "leads.assign", "leads.manage"] },
  { key: "lead_contacts", group: "Sales", label: "Lead phone numbers and emails", info: "See phone numbers and emails on leads. The person who brought a lead and its caller always see them.", view: ["leads.contacts"], edit: [] },
  { key: "clients", group: "Projects", label: "Client master", info: "View: see clients. Edit: create and edit clients.", view: ["clients.view"], edit: ["clients.manage"] },
  { key: "projects", group: "Projects", label: "Projects", info: "View: see every project. Turn View off and they see only the projects they're assigned to (as PM, Team Lead or member). Edit: create projects and change their team, stage and status.", view: ["projects.view_all"], edit: ["projects.manage"] },
  { key: "assign", group: "Projects", label: "Project assignment", info: "Assign Project Managers and Team Leads to any project.", view: [], edit: ["projects.assign"] },
  { key: "tasks", group: "Projects", label: "Tasks", info: "Create, assign and edit tasks on projects.", view: [], edit: ["tasks.manage"] },
  { key: "project_billing", group: "Projects", label: "Project billing", info: "Billing lines, caps and extra hours.", view: [], edit: ["projects.billing"] },
  { key: "own_timesheet", group: "Timesheets", label: "Fills a daily timesheet", info: "Logs their own hours every working day. On for employees; switch it on for a TL or PM who also logs hours. Only people with this count towards expected and unfilled hours.", view: [], edit: ["time.own"] },
  { key: "approve_team", group: "Timesheets", label: "Approve own team's sheets", info: "Approve or send back sheets of people who report to them.", view: [], edit: ["time.approve_team"] },
  { key: "approve_all", group: "Timesheets", label: "Approve any sheet", info: "Approve or send back anyone's sheet.", view: [], edit: ["time.approve_all"] },
  { key: "standups", group: "Timesheets", label: "Everyone's standups", info: "See standups and the morning report for everyone.", view: ["standup.view_all"], edit: [] },
  { key: "leave_team", group: "Leave", label: "Approve team leave", info: "Approve leave and WFH for people who report to them.", view: [], edit: ["leave.approve_team"] },
  { key: "leave_manage", group: "Leave", label: "Leave management", info: "Leave types, credits, holidays and working days.", view: [], edit: ["leave.manage"] },
  { key: "events", group: "Leave", label: "Event management", info: "Add and edit calendar events.", view: [], edit: ["events.manage"] },
  { key: "invoices", group: "Billing", label: "Invoices and payments", info: "View: see invoices. Edit: create, cancel and refund invoices and record payments.", view: ["invoices.view"], edit: ["invoices.manage", "payments.record", "refunds.manage"] },
  { key: "money", group: "Billing", label: "Amounts and rates", info: "View: see amounts, rates, revenue and costs. Edit: record expenses.", view: ["money.view"], edit: ["expenses.manage"] },
  { key: "reports", group: "Reports", label: "Reporting", info: "Team, sheet and leave reporting for everyone.", view: ["reports.view"], edit: [] },
  { key: "performance_team", group: "Reports", label: "Team performance", info: "Performance of the people who report to them.", view: ["performance.view_team"], edit: [] },
  { key: "performance_all", group: "Reports", label: "Everyone's performance", info: "Performance of everyone in the company.", view: ["performance.view"], edit: [] },
  { key: "import_export", group: "Company", label: "Import and export", info: "Import and export CSV and Excel data.", view: [], edit: ["import_export"] },
  { key: "assets", group: "Company", label: "Accessories", info: "Manage company accessories and who has them.", view: [], edit: ["assets.manage"] },
  { key: "audit", group: "Company", label: "Change history", info: "See who changed what.", view: ["audit.view"], edit: [] },
  { key: "masters", group: "Company", label: "Masters and onboarding", info: "Work types, onboarding sources and accounts, communication types and project stages.", view: [], edit: ["masters.manage"] },
  { key: "settings", group: "Company", label: "Company settings", info: "Branding and colours, work policies, tax, sign-in, the assistant, alerts and backups.", view: [], edit: ["settings.manage"] },
];

/** What a set of permissions gives for one module. Modules with only view permissions use hidden/view; with only edit permissions, hidden/edit. */
export function accessFor(m: AccessModule, perms: Iterable<string>): Access {
  const s = new Set(perms);
  if (m.edit.length && m.edit.every((p) => s.has(p))) return "edit";
  if (m.view.length && m.view.every((p) => s.has(p))) return "view";
  return "hidden";
}

/** Applies a person's overrides to the permissions their roles give. */
export function applyAccessOverrides(perms: Set<string>, overrides: Record<string, Access> | null | undefined) {
  for (const m of ACCESS_MODULES) {
    const o = overrides?.[m.key];
    if (!o) continue;
    if (o === "hidden" || (o === "view" && !m.view.length)) { for (const p of [...m.view, ...m.edit]) perms.delete(p); continue; }
    for (const p of m.view) perms.add(p);
    if (o === "edit") for (const p of m.edit) perms.add(p);
    else for (const p of m.edit) perms.delete(p);
  }
  return perms;
}
