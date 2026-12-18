-- Adds 50 demo leads to one company, spread across the pipeline (New to Negotiation, and some Lost), with calls.
-- Every demo lead has an @example.com email and external_ref 'demo-seed', so remove-demo-leads.sql can take them out again.
-- Run on the server:  docker compose exec -T postgres psql -U eszy_owner -d eszy -v slug=techarchsoftwares < scripts/tas-demo/seed-demo-leads.sql
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('app.tenant_id', coalesce((SELECT id::text FROM tenants WHERE slug = :'slug'), ''), true) IS NOT NULL AS ok \gset
DO $$
DECLARE
  tid uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  sellers uuid[]; owner uuid; sources uuid[]; source_names text[]; reasons uuid[];
  stage text; who uuid; caller uuid; made timestamptz; i int; n int;
  companies text[] := ARRAY['Brightwave Studios','Northpeak Logistics','Cedar & Co Interiors','Lumen Health','Orbit Fintech','Greenfield Organics','BluePine Travel','Atlas Fitness','Copperline Legal','Harbor Realty',
    'Nimbus Analytics','Saffron Foods','Vertex Robotics','Kindred Pets','Mosaic Learning','Pinnacle Auto','Quartz Jewellery','Riverstone Hotels','Solace Wellness','Tidal Energy',
    'UrbanNest Homes','Velvet Fashion','Willow Dental','Zephyr Drones','Amber Bakery','Bolt Courier','Crest Insurance','Delta Events','Ember Coffee','Fable Books',
    'Grove Gardens','Halo Security','Iris Optics','Juniper Spa','Keystone Builders','Lattice Software','Maple Clinics','Nova Media','Oak Furniture','Prism Marketing',
    'Quill Publishing','Ridge Outdoor','Sable Watches','Terra Farms','Unity Charity','Vista Tours','Wren Studio','Xeno Labs','Yonder Apps','Zest Juice'];
  people text[] := ARRAY['Emma Clarke','Liam Turner','Olivia Hughes','Noah Patel','Ava Martin','Ethan Brooks','Sophia Reed','Mason Gray','Isabella Ward','Lucas Price'];
  countries text[] := ARRAY['US','GB','AU','CA','AE','DE','IN','SG','NL','IE'];
  needs text[] := ARRAY['New website on WordPress','Shopify store redesign','Mobile app (iOS and Android)','SEO and content for 6 months','CRM and lead automation','Web app MVP','Landing pages and ads','Booking system','Dashboard for sales data','Website speed and security fixes'];
  -- 50 leads: how many at each stage.
  plan text[] := array_cat(array_cat(array_cat(array_fill('new'::text, ARRAY[10]), array_fill('contacted'::text, ARRAY[9])), array_cat(array_fill('follow_up'::text, ARRAY[7]), array_fill('qualified'::text, ARRAY[7]))),
                 array_cat(array_cat(array_fill('proposal_sent'::text, ARRAY[6]), array_fill('negotiation'::text, ARRAY[5])), array_fill('lost'::text, ARRAY[6])));
  lid uuid; calls int;
BEGIN
  IF tid IS NULL THEN RAISE EXCEPTION 'No company with that slug'; END IF;
  IF EXISTS (SELECT 1 FROM leads WHERE tenant_id = tid AND external_ref = 'demo-seed') THEN RAISE EXCEPTION 'Demo leads are already there. Run remove-demo-leads.sql first to add them again.'; END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = tid AND is_owner LIMIT 1;
  SELECT array_agg(DISTINCT u.id) INTO sellers FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
   WHERE u.tenant_id = tid AND u.status <> 'disabled' AND r.key IN ('sales', 'sales_tl');
  IF sellers IS NULL THEN sellers := ARRAY[owner]; END IF;
  SELECT array_agg(id ORDER BY name), array_agg(name ORDER BY name) INTO sources, source_names FROM project_sources WHERE tenant_id = tid;
  SELECT array_agg(id) INTO reasons FROM lost_reasons WHERE tenant_id = tid;
  FOR i IN 1..50 LOOP
    stage := plan[i];
    who := sellers[1 + (i * 7) % array_length(sellers, 1)];
    caller := sellers[1 + (i * 3) % array_length(sellers, 1)];
    made := now() - make_interval(days => 2 + (i * 37) % 85, hours => (i * 5) % 9);
    n := 1 + (i - 1) % array_length(sources, 1);
    INSERT INTO leads (tenant_id, title, contact_name, email, phone, company, country, source, source_id, notes, estimated_value_minor, budget_currency,
                       bringer_id, caller_id, status, direction, priority, next_follow_up_at, external_ref, created_at, updated_at, lost_reason_id, lost_note, lost_at)
    VALUES (tid, companies[i] || ' · ' || needs[1 + i % 10], people[1 + i % 10], lower(replace(split_part(people[1 + i % 10], ' ', 1), ' ', '')) || '@' || lower(replace(replace(companies[i], ' & ', ''), ' ', '')) || '.example.com',
            '+1 555 01' || lpad((i * 13 % 100)::text, 2, '0'), companies[i], countries[1 + i % 10], coalesce(source_names[n], 'Direct'), sources[n],
            'Demo lead. Wants: ' || needs[1 + i % 10] || '.', (1500 + (i * 917) % 18500) * 100, 'USD',
            who, CASE WHEN stage = 'new' THEN NULL ELSE caller END, stage, CASE WHEN i % 3 = 0 THEN 'outbound' ELSE 'inbound' END,
            CASE WHEN i % 7 = 0 THEN 'high' WHEN i % 5 = 0 THEN 'low' ELSE 'normal' END,
            CASE WHEN stage IN ('contacted', 'follow_up', 'qualified', 'proposal_sent', 'negotiation') THEN date_trunc('hour', now()) + make_interval(days => (i % 9) - 2, hours => 1) END,
            'demo-seed', made, made + interval '1 day',
            CASE WHEN stage = 'lost' THEN reasons[1 + i % greatest(1, coalesce(array_length(reasons, 1), 1))] END,
            CASE WHEN stage = 'lost' THEN 'Went quiet after the proposal.' ELSE '' END, CASE WHEN stage = 'lost' THEN made + interval '10 days' END)
    RETURNING id INTO lid;
    -- Calls, so the stages and the sales numbers look real.
    calls := CASE stage WHEN 'new' THEN 0 WHEN 'contacted' THEN 1 WHEN 'follow_up' THEN 2 WHEN 'qualified' THEN 2 ELSE 3 END;
    FOR n IN 1..calls LOOP
      INSERT INTO lead_calls (tenant_id, lead_id, caller_id, outcome, notes, called_at)
      VALUES (tid, lid, caller, CASE WHEN n = calls AND stage = 'lost' THEN 'not_interested' WHEN n = 1 AND i % 4 = 0 THEN 'no_answer' WHEN stage = 'follow_up' THEN 'follow_up' ELSE 'interested' END,
              (ARRAY['Intro call, shared portfolio.', 'Discussed scope and timeline.', 'Sent proposal, waiting on budget sign-off.'])[n], made + make_interval(days => n * 2));
    END LOOP;
  END LOOP;
  RAISE NOTICE 'Added 50 demo leads';
END $$;
SELECT status, count(*) FROM leads WHERE tenant_id = current_setting('app.tenant_id')::uuid AND external_ref = 'demo-seed' GROUP BY 1 ORDER BY 2 DESC;
COMMIT;
