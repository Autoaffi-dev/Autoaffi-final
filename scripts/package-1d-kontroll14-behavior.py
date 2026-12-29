#!/usr/bin/env python3
"""Kontroll 14 behavior checks. App and SQL must share one local disposable database."""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = os.environ.get("AUTOAFFI_BEHAVIOR_BASE", "http://127.0.0.1:3036")
WORKDIR = os.environ.get("AUTOAFFI_BEHAVIOR_WORKDIR", "/tmp/autoaffi-1d-kontroll14-work")
SOCK = os.environ.get("AUTOAFFI_SQL_SOCK", "/tmp/autoaffi-1d-kontroll14-sock")
PORT = os.environ.get("AUTOAFFI_SQL_PORT", "55471")
CREATED_DRAFTS = []
CREATED_OFFERS = []
PREEXISTING_OFFERS = set()
USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"
OUTSIDE = "99999999-9999-4999-8999-999999999999"
OFFER_8 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OFFER_9 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
PRODUCT_7 = ""
RUN = os.environ.get("AUTOAFFI_BEHAVIOR_RUN", "k14-" + os.urandom(3).hex())
OFFER_4 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
FAILURES = []


def note(text):
    print(text, flush=True)


def fail(text):
    FAILURES.append(text)
    note("FAIL " + text)


def abort(text):
    note("ABORT " + text)
    raise SystemExit(2)


def psql(sql):
    raw = subprocess.check_output([
        "/usr/lib/postgresql/17/bin/psql", "-h", SOCK, "-p", PORT,
        "-U", "autoaffi", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-tA", "-c", sql,
    ], text=True)
    lines = [line for line in raw.splitlines() if line and not line.startswith(("INSERT ", "UPDATE ", "DELETE ", "SELECT "))]
    return "\n".join(lines).strip()


def mint(user, email):
    env = os.environ.copy()
    env["NEXTAUTH_SECRET"] = "autoaffi-1d-kontroll3-local-nextauth-secret"
    script = f"""
import {{ encode }} from "next-auth/jwt";
const token = await encode({{
  secret: process.env.NEXTAUTH_SECRET,
  token: {{ sub: "google-{user}", email: "{email}", name: "Synthetic", aa_uid: "{user}" }},
}});
process.stdout.write(token);
"""
    return subprocess.check_output(["node", "--input-type=module", "-e", script], cwd=WORKDIR, env=env, text=True)


def api(path, token, method="GET", body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("cookie", "next-auth.session-token=" + token)
    if body is not None:
        req.add_header("content-type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            return res.status, json.loads(res.read().decode() or "{}")
    except urllib.error.HTTPError as err:
        raw = err.read().decode()
        try:
            payload = json.loads(raw or "{}")
        except Exception:
            payload = {"raw": raw}
        return err.code, payload


def draft_row(draft_id):
    if not draft_id:
        return ""
    return psql(
        "select hook || '|' || version || '|' || coalesce(offer_id::text,'') || '|' || coalesce(offer_link,'') || '|' || coalesce(offer_state,'') || '|' || client_draft_key from user_content_drafts where id='"
        + draft_id + "'"
    )


def grant_pair():
    return psql(
        "select has_table_privilege('service_role', 'user_content_drafts', 'INSERT') || '|' || has_table_privilege('service_role', 'user_content_drafts', 'UPDATE')"
    )


def set_grants(pair):
    insert, update = pair.split("|")
    psql(("grant" if insert == "true" else "revoke") + " insert on user_content_drafts " + ("to" if insert == "true" else "from") + " service_role")
    psql(("grant" if update == "true" else "revoke") + " update on user_content_drafts " + ("to" if update == "true" else "from") + " service_role")


def confirm_same_database(token):
    parsed = urlparse(BASE)
    if parsed.hostname not in ("127.0.0.1", "localhost") or parsed.scheme != "http":
        abort("app address is not a local loopback server")
    if SOCK != "/tmp/autoaffi-1d-kontroll14-sock" or PORT != "55471":
        abort("SQL socket is not the Kontroll 14 disposable socket")
    marker = psql("select id from kontroll14_env_marker where id='kontroll14-disposable'")
    if marker != "kontroll14-disposable":
        abort("disposable marker missing")
    probe = RUN + "-probe"
    psql(
        "insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state, version) "
        f"values ('{USER_A}', '{probe}', 'posts', 'Probe', '', 'Probe', 'none', 1)"
    )
    status, body = api("/api/dashboard/content-drafts", token)
    drafts = body.get("drafts") or []
    found = any(item.get("client_draft_key") == probe for item in drafts)
    psql(f"delete from user_content_drafts where user_id='{USER_A}' and client_draft_key='{probe}'")
    if status != 200 or not found:
        abort(f"app and SQL are not the same disposable database status={status}")
    note("ENV same disposable database")


def prove_wrong_environment_aborts():
    env = os.environ.copy()
    env["AUTOAFFI_BEHAVIOR_BASE"] = BASE
    env["AUTOAFFI_SQL_SOCK"] = "/tmp/autoaffi-1d-kontroll10-sock"
    env["AUTOAFFI_SQL_PORT"] = "55465"
    env["AUTOAFFI_ENV_CHECK_ONLY"] = "1"
    result = subprocess.run([sys.executable, os.path.abspath(__file__)], env=env, capture_output=True, text=True)
    note(f"ENV wrong status={result.returncode} out={result.stdout.strip()}")
    if result.returncode != 2 or "ABORT" not in result.stdout:
        fail("a run against the shared database did not abort")


def key(name):
    return f"{RUN}-{name}"


def remember_draft(draft_id, user_id):
    if not draft_id:
        return
    owner = psql(f"select user_id from user_content_drafts where id='{draft_id}'")
    if owner == user_id and draft_id not in CREATED_DRAFTS:
        CREATED_DRAFTS.append(draft_id)


def remember_offer(offer_id, user_id):
    if not offer_id or offer_id in PREEXISTING_OFFERS:
        return
    owner = psql(f"select user_id from user_offers where id='{offer_id}'")
    if owner == user_id and offer_id not in CREATED_OFFERS:
        CREATED_OFFERS.append(offer_id)


def offer_columns():
    return psql("select coalesce(string_agg(to_jsonb(user_offers)::text, E'\\n' order by id), '') from user_offers")


def existing_ext7():
    return psql(
        "select id from user_offers where user_id='" + USER_A + "' and source='warriorplus' and external_id='ext7' limit 1"
    )


def seed():
    psql("""
      insert into product_index (source, external_id, title, product_url, is_active, is_approved)
      values
        ('warriorplus', 'ext7', 'Camera Pro 7', 'https://example.test/camera-7', true, true),
        ('warriorplus', 'ext6', 'Camera Pro 6', 'https://example.test/camera-6', true, true)
      on conflict (source, external_id) do update set title=excluded.title, product_url=excluded.product_url, is_active=true, is_approved=true;
    """)
    names = ["post-first", "post-8", "post-none", "copy-post", "copy-reel", "other-post", "other-reel", "copy-post-b", "copy-reel-b"]
    existing_key = psql("select client_draft_key from user_content_drafts where client_draft_key in ('" + "','".join(key(name) for name in names) + "') limit 1")
    if existing_key:
        abort("reserved draft key already exists")
    psql(f"insert into auth.users (id) values ('{USER_A}'), ('{USER_B}'), ('{OUTSIDE}') on conflict do nothing;")
    offer_rows = psql(f"""
      insert into user_offers (id, user_id, source, title, is_primary, affiliate_link)
      values
        ('{OFFER_8}', '{USER_A}', 'byo', 'Offer 8', true, '/go/offer/{OFFER_8}'),
        ('{OFFER_9}', '{USER_A}', 'byo', 'Offer 9', false, '/go/offer/{OFFER_9}'),
        ('{OFFER_4}', '{USER_A}', 'byo', 'Offer 4', false, '/go/offer/{OFFER_4}')
      returning id;
    """)
    CREATED_OFFERS.extend([item for item in offer_rows.splitlines() if item])
    draft_rows = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values
        ('{USER_A}', '{key("post-first")}', 'posts', '{RUN} Post first', '', '{RUN} Post first', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', '{key("post-8")}', 'posts', '{RUN} Post eight', '', '{RUN} Post eight', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', '{key("post-none")}', 'posts', '{RUN} Post none', '', '{RUN} Post none', null, null, 'none', 1),
        ('{USER_A}', '{key("copy-post")}', 'posts', '{RUN} Copy post', '', '{RUN} Copy post', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', '{key("copy-reel")}', 'reels', '{RUN} Copy reel', '', '{RUN} Copy reel', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', '{key("other-post")}', 'posts', '{RUN} Other post', '', '{RUN} Other post', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', '{key("other-reel")}', 'reels', '{RUN} Other reel', '', '{RUN} Other reel', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', '{key("copy-post-b")}', 'posts', '{RUN} Copy post B', '', '{RUN} Copy post B', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', '{key("copy-reel-b")}', 'reels', '{RUN} Copy reel B', '', '{RUN} Copy reel B', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      returning id || '|' || client_draft_key;
    """)
    ids = {}
    for row in draft_rows.splitlines():
        draft_id, draft_key = row.split("|", 1)
        ids[draft_key[len(RUN) + 1:]] = draft_id
        CREATED_DRAFTS.append(draft_id)
    return ids


def prepare(context, token):
    context.add_cookies([{"name": "next-auth.session-token", "value": token, "url": BASE}])
    context.add_init_script("""
      localStorage.setItem('autoaffi_tour_done','1');
      localStorage.setItem('autoaffi_creator_mode','beginner');
      localStorage.setItem('autoaffi_beginner_until', String(Date.now()+86400000));
      window.__copied = '';
      navigator.clipboard.writeText = async (text) => { window.__copied = String(text || ''); };
    """)


def open_page(page, path):
    page.goto(BASE + path, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(900)
    if page.get_by_role("button", name="Skip tour").count():
        page.get_by_role("button", name="Skip tour").click()
        page.wait_for_timeout(200)


def posts_search(page):
    if page.get_by_text("Content + sell a product").count():
        page.get_by_text("Content + sell a product").click()
    page.get_by_placeholder("ex: AI video tool, email course, membership...").fill("camera")
    page.get_by_role("button", name="Search").click()
    page.wait_for_timeout(900)


def choose_camera(page, name):
    page.locator("button").filter(has_text="Result").filter(has_text=name).first.click()
    page.wait_for_timeout(1400)
    remember_offer(PRODUCT_7, USER_A)


def copied(page):
    return page.evaluate("window.__copied || ''")


def copy_both(page):
    page.evaluate("window.__copied = ''")
    link = ""
    if page.get_by_role("button", name="Copy affiliate link").count():
        page.get_by_role("button", name="Copy affiliate link").click()
        page.wait_for_timeout(200)
        link = copied(page)
    page.evaluate("window.__copied = ''")
    page.get_by_role("button", name="Copy entire post").click()
    page.wait_for_timeout(200)
    return link, copied(page)


def continue_draft(page, label):
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator("#my-drafts li").filter(has_text=label).get_by_role("button", name="Continue editing").click()
    page.wait_for_timeout(1600)


def expect_link(label, link, whole, offer_id):
    if offer_id:
        if offer_id not in link or offer_id not in whole:
            fail(f"{label} copied the wrong link link={link} whole={whole}")
        if offer_id != PRODUCT_7 and (PRODUCT_7 in link or PRODUCT_7 in whole):
            fail(f"{label} still copied product 7")
    elif link or "Link:" in whole or PRODUCT_7 in whole:
        fail(f"{label} copied a link when the draft has none link={link} whole={whole}")


def pending_keys(page):
    return page.evaluate("""() => Object.keys(sessionStorage).filter(k => k.startsWith('autoaffi-pending-copy:')).sort()""")


def pending_payload(page, draft_id, channel="posts"):
    return page.evaluate(
        """([user, channel, draftId]) => {
          const keys = [
            `autoaffi-pending-copy:${user}:${channel}:${draftId}`,
            `autoaffi-pending-copy:${user}:${channel}:copy:${draftId}`,
          ];
          for (const key of keys) {
            const raw = sessionStorage.getItem(key);
            if (raw) return raw;
          }
          return '';
        }""",
        [USER_A, channel, draft_id],
    )


def open_editor(page, channel, draft_id):
    open_page(page, f"/login/dashboard/content-optimizer/{channel}?draft={draft_id}")
    if channel == "reels" and page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(300)


def reset_origin(channel, draft_id, hook):
    psql(
        f"update user_content_drafts set hook='{hook}', body='{hook}', caption='', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{draft_id}'"
    )


def lose_copy(browser, token, channel, draft_id, draft_key, hook, width=1440):
    reset_origin(channel, draft_id, hook)
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    open_editor(page, channel, draft_id)
    page.locator("textarea").nth(0).fill("Local1")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    lost = {"on": True}

    def lose(route):
        if route.request.method == "POST" and lost["on"]:
            route.fetch()
            route.abort()
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts", lose)
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1100)
    lost["on"] = False
    copy_id = psql(
        f"select id from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Local1' and client_draft_key <> '{draft_key}' order by created_at desc limit 1"
    )
    copy_key = psql(f"select client_draft_key from user_content_drafts where id='{copy_id}'") if copy_id else ""
    remember_draft(copy_id, USER_A)
    note(f"S2 {channel} lost copy={draft_row(copy_id) if copy_id else 'none'} pending={pending_keys(page)}")
    if not copy_id:
        fail(f"S2 {channel} did not store the copy before the lost response")
    return context, page, copy_id, copy_key


def section1_continue(browser, token, ids, second_name, second_label, expect_offer, width):
    psql(f"update user_content_drafts set hook='{RUN} Post first', body='{RUN} Post first', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['post-first']}'")
    if second_name == "post-8":
        psql(f"update user_content_drafts set hook='{RUN} Post eight', body='{RUN} Post eight', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['post-8']}'")
    else:
        psql(f"update user_content_drafts set hook='{RUN} Post none', body='{RUN} Post none', offer_id=null, offer_link=null, offer_state='none', version=1 where id='{ids['post-none']}'")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['post-first']}")
    page.locator("textarea").nth(0).fill("First draft seven")
    posts_search(page)
    choose_camera(page, "Camera Pro 7")
    continue_draft(page, second_label)
    link, whole = copy_both(page)
    note(f"S1 continue {width} {second_name} link={link} sql={draft_row(ids[second_name])}")
    expect_link(f"S1 continue {second_name}", link, whole, expect_offer)
    context.close()


def reload_after_conflict(browser, token, ids, server_offer, label, width, delayed=False, fail_read=False, explicit=False):
    psql(f"update user_content_drafts set hook='{RUN} Post first', body='{RUN} Post first', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['post-first']}'")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    held = []
    holding = {"on": False}
    failing = {"on": False}

    def hold_reload(route):
        if route.request.method == "GET" and "id=" in route.request.url and holding["on"]:
            held.append(route)
            return
        if route.request.method == "GET" and "id=" in route.request.url and failing["on"]:
            route.abort()
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts?*", hold_reload)
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['post-first']}")
    posts_search(page)
    choose_camera(page, "Camera Pro 7")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": key("post-first"), "channel": "posts",
        "hook": "Other editor changed", "caption": "", "body": "Other editor changed",
        "offerId": server_offer, "expectedVersion": 1,
    })
    page.locator("textarea").nth(0).fill("Local conflict text")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(900)
    if delayed or fail_read:
        holding["on"] = delayed
        failing["on"] = fail_read
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(500)
        link_wait, whole_wait = copy_both(page)
        note(f"RELOAD {label} wait link={link_wait} text={page.locator('textarea').nth(0).input_value()!r}")
        if PRODUCT_7 in link_wait or PRODUCT_7 in whole_wait:
            fail(f"RELOAD {label} copied product 7 while the saved draft was not loaded")
        if fail_read:
            failing["on"] = False
            page.wait_for_timeout(400)
            if page.locator("textarea").nth(0).input_value() != "Local conflict text":
                fail(f"RELOAD {label} lost the customer text after a failed read")
            context.close()
            return
        holding["on"] = False
        for route in held:
            route.continue_()
        held.clear()
        page.wait_for_timeout(1400)
    else:
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(1400)
    link, whole = copy_both(page)
    sql = draft_row(ids["post-first"])
    note(f"RELOAD {label} after link={link} sql={sql} text={page.locator('textarea').nth(0).input_value()!r}")
    expect_link(f"RELOAD {label} after", link, whole, server_offer or "")
    if page.locator("textarea").nth(0).input_value() != "Other editor changed":
        fail(f"RELOAD {label} did not load the saved text")
    page.locator("textarea").nth(0).fill("Other editor changed edited")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1000)
    link2, whole2 = copy_both(page)
    sql2 = draft_row(ids["post-first"])
    note(f"RELOAD {label} saved link={link2} sql={sql2}")
    expect_link(f"RELOAD {label} saved", link2, whole2, server_offer or "")
    if server_offer and server_offer not in sql2:
        fail(f"RELOAD {label} text save changed the stored product sql={sql2}")
    if not server_offer and "none" not in sql2:
        fail(f"RELOAD {label} text save attached a product sql={sql2}")
    open_editor(page, "posts", ids["post-first"])
    link3, whole3 = copy_both(page)
    note(f"RELOAD {label} reopen link={link3} sql={draft_row(ids['post-first'])}")
    expect_link(f"RELOAD {label} reopen", link3, whole3, server_offer or "")
    if explicit:
        posts_search(page)
        choose_camera(page, "Camera Pro 7")
        page.locator("textarea").nth(0).fill("Chose seven after reload")
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(1000)
        link4, whole4 = copy_both(page)
        chosen = psql(f"select coalesce(offer_id::text,'') from user_content_drafts where id='{ids['post-first']}'")
        note(f"RELOAD {label} explicit link={link4} offer={chosen}")
        if chosen != PRODUCT_7 or PRODUCT_7 not in link4 or PRODUCT_7 not in whole4:
            fail("explicit product 7 choice after reload did not copy and save that product")
    context.close()


def delayed_continue(browser, token, ids):
    psql(f"update user_content_drafts set hook='{RUN} Post none', body='{RUN} Post none', offer_id=null, offer_link=null, offer_state='none', version=1 where id='{ids['post-none']}'")
    psql(f"update user_content_drafts set hook='{RUN} Post first', body='{RUN} Post first', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['post-first']}'")
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    prepare(context, token)
    page = context.new_page()
    held = []
    holding = {"on": False}

    def hold_select(route):
        if route.request.method == "POST" and holding["on"]:
            held.append(route)
            return
        route.continue_()

    page.route("**/api/offers/select", hold_select)
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['post-first']}")
    posts_search(page)
    holding["on"] = True
    page.locator("button").filter(has_text="Result").filter(has_text="Camera Pro 7").first.click()
    page.wait_for_timeout(400)
    continue_draft(page, RUN + " Post none")
    holding["on"] = False
    for route in held:
        route.continue_()
    held.clear()
    page.wait_for_timeout(1200)
    link, whole = copy_both(page)
    sql = draft_row(ids["post-none"])
    note(f"S1 delayed continue link={link} sql={sql}")
    expect_link("S1 delayed continue", link, whole, "")
    context.close()


def section2_preserve(browser, token, channel, draft_id, draft_key, hook):
    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key, hook)
    other = browser.new_context(viewport={"width": 1440, "height": 900})
    prepare(other, token)
    other_page = other.new_page()
    open_editor(other_page, channel, copy_id)
    other_page.locator("textarea").nth(0).fill("Other tab edit")
    other_page.get_by_role("button", name="Save changes").click()
    other_page.wait_for_timeout(900)
    other.close()
    if page.get_by_role("button", name="Save as a separate copy").count():
        page.get_by_role("button", name="Save as a separate copy").click()
        page.wait_for_timeout(1000)
    after_retry = draft_row(copy_id)
    note(f"S2 preserve {channel} retry sql={after_retry} text={page.locator('textarea').nth(0).input_value()!r}")
    if "Other tab edit|2|" not in after_retry:
        fail(f"S2 {channel} retry changed the independently edited copy")
    if page.locator("textarea").nth(0).input_value() != "Local1":
        fail(f"S2 {channel} retry dropped the local text")
    page.locator("textarea").nth(0).fill("Next local")
    if page.get_by_role("button", name="Save changes").count() and not page.get_by_role("button", name="Save changes").is_disabled():
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(800)
    if "Other tab edit|2|" not in draft_row(copy_id):
        fail(f"S2 {channel} normal save replaced an unseen copy version")
    page.once("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="Replace the newer saved version").click()
    page.wait_for_timeout(1000)
    replaced = draft_row(copy_id)
    note(f"S2 preserve {channel} confirmed replace sql={replaced}")
    if "Next local|3|" not in replaced:
        fail(f"S2 {channel} confirmed replacement did not use the version the customer saw")
    context.close()

    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key, hook)
    page.locator("textarea").nth(0).fill("Later text")
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    open_editor(page, channel, copy_id)
    copy_text = page.locator("textarea").nth(0).input_value()
    open_editor(page, channel, draft_id)
    original_text = page.locator("textarea").nth(0).input_value()
    note(f"S2 later {channel} copy_text={copy_text!r} original_text={original_text!r} copy={draft_row(copy_id)} original={draft_row(draft_id)}")
    if copy_text != "Later text":
        fail(f"S2 {channel} later text did not return on the copy")
    if "Local1|1|" not in draft_row(copy_id) or "Server2|2|" not in draft_row(draft_id):
        fail(f"S2 {channel} changed a stored row while keeping later text local")
    context.close()

    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key, hook)
    open_editor(page, channel, draft_id)
    if page.get_by_role("button", name="Save as a separate copy").count():
        page.get_by_role("button", name="Save as a separate copy").click()
        page.wait_for_timeout(1000)
    else:
        fail(f"S2 {channel} could not resume the unclear copy after reopen")
    copies = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and client_draft_key='{copy_key}'")
    note(f"S2 reopen {channel} copies={copies} pending={pending_keys(page)} original={draft_row(draft_id)} copy={draft_row(copy_id)}")
    if copies != "1" or "Server2|2|" not in draft_row(draft_id):
        fail(f"S2 {channel} reopen created another copy or changed the original")
    context.close()


def save_other_then_resume(browser, token, channel, draft_id, draft_key, hook, other_id, other_hook):
    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key, hook)
    before = pending_payload(page, draft_id, channel)
    open_editor(page, channel, other_id)
    page.locator("textarea").nth(0).fill(other_hook + " saved")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(900)
    after_save = pending_payload(page, draft_id, channel)
    note(f"S2 other-save {channel} pending_before={bool(before)} pending_after={bool(after_save)} other={draft_row(other_id)}")
    if not after_save or copy_key not in after_save:
        fail(f"S2 {channel} saving another draft removed the unclear copy attempt")
    open_editor(page, channel, draft_id)
    resumed = pending_payload(page, draft_id, channel)
    if page.get_by_role("button", name="Save as a separate copy").count():
        page.get_by_role("button", name="Save as a separate copy").click()
        page.wait_for_timeout(1000)
    copies = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and client_draft_key='{copy_key}'")
    note(f"S2 other-save {channel} resume copies={copies} key={copy_key} pending={pending_keys(page)} resumed={bool(resumed)}")
    if copies != "1":
        fail(f"S2 {channel} resume after saving another draft created a second copy")
    if draft_row(other_id).split("|")[0] != other_hook + " saved":
        fail(f"S2 {channel} later resume changed the other draft")
    context.close()


def two_unclear_attempts(browser, token, channel, first_id, first_key, first_hook, second_id, second_key, second_hook):
    context, page, copy_a, key_a = lose_copy(browser, token, channel, first_id, first_key, first_hook)
    reset_origin(channel, second_id, second_hook)
    open_editor(page, channel, second_id)
    page.locator("textarea").nth(0).fill("Local1")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": second_key, "channel": channel,
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    lost = {"on": True}

    def lose(route):
        if route.request.method == "POST" and lost["on"]:
            route.fetch()
            route.abort()
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts", lose)
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1100)
    lost["on"] = False
    copy_b = psql(
        f"select id from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Local1' and client_draft_key <> '{second_key}' and id <> '{copy_a}' order by created_at desc limit 1"
    )
    remember_draft(copy_b, USER_A)
    key_b = psql(f"select client_draft_key from user_content_drafts where id='{copy_b}'") if copy_b else ""
    pending_a = pending_payload(page, first_id, channel)
    pending_b = pending_payload(page, second_id, channel)
    note(f"S2 two {channel} pending_a={bool(pending_a)} pending_b={bool(pending_b)} keys={key_a},{key_b}")
    if not pending_a or key_a not in pending_a or not pending_b or key_b not in pending_b:
        fail(f"S2 {channel} did not keep two unclear copy attempts")
    open_editor(page, channel, first_id)
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    open_editor(page, channel, second_id)
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    count_a = psql(f"select count(*) from user_content_drafts where client_draft_key='{key_a}'")
    count_b = psql(f"select count(*) from user_content_drafts where client_draft_key='{key_b}'")
    note(f"S2 two {channel} count_a={count_a} count_b={count_b} other_first={draft_row(first_id)} other_second={draft_row(second_id)}")
    if count_a != "1" or count_b != "1":
        fail(f"S2 {channel} resuming two unclear attempts did not keep one copy each")
    if "Server2|2|" not in draft_row(first_id) or "Server2|2|" not in draft_row(second_id):
        fail(f"S2 {channel} resuming copies changed an original draft")
    context.close()
    return copy_a, copy_b


def explicit_new_copy(browser, token, channel, draft_id, draft_key, hook, width=1440):
    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key, hook, width)
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": copy_key, "channel": channel,
        "hook": "Other tab edit", "caption": "", "body": "Other tab edit", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    note(f"S2 new {channel} identified sql={draft_row(copy_id)} button={page.get_by_role('button', name='Save this text as a new separate copy').count()}")
    if "Other tab edit|2|" not in draft_row(copy_id):
        fail(f"S2 {channel} retry changed the independently edited copy")
    if not page.get_by_role("button", name="Save this text as a new separate copy").count():
        fail(f"S2 {channel} did not offer a new separate copy after the changed copy was identified")
    if page.get_by_role("button", name="Save changes").count() and not page.get_by_role("button", name="Save changes").is_disabled():
        fail(f"S2 {channel} normal save stayed available during the unresolved copy conflict")
    page.locator("textarea").nth(0).fill("Another copy")
    page.get_by_role("button", name="Save this text as a new separate copy").evaluate("""button => { button.click(); button.click(); }""")
    page.wait_for_timeout(1200)
    new_id = psql(
        f"select id from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Another copy' and client_draft_key <> 'draft-reels-older-copy' order by created_at desc limit 1"
    )
    new_count = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Another copy' and client_draft_key <> 'draft-reels-older-copy' and client_draft_key <> 'draft-reels-1700000000000-oldcopy'")
    remember_draft(new_id, USER_A)
    note(f"S2 new {channel} rows={new_count} new={draft_row(new_id)} old={draft_row(copy_id)} original={draft_row(draft_id)} pending={pending_keys(page)}")
    if new_count != "1" or "Another copy|1|" not in draft_row(new_id):
        fail(f"S2 {channel} explicit new copy did not store the current text once")
    if "Other tab edit|2|" not in draft_row(copy_id) or OFFER_9 not in draft_row(copy_id):
        fail(f"S2 {channel} explicit new copy changed the other editor version")
    if "Server2|2|" not in draft_row(draft_id):
        fail(f"S2 {channel} explicit new copy changed the original")
    open_editor(page, channel, new_id)
    note(f"S2 new {channel} reopen text={page.locator('textarea').nth(0).input_value()!r} sql={draft_row(new_id)}")
    if page.locator("textarea").nth(0).input_value() != "Another copy":
        fail(f"S2 {channel} reopening the new copy did not show its text")
    context.close()

    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key, hook, width)
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": copy_key, "channel": channel,
        "hook": "Other tab edit", "caption": "", "body": "Other tab edit", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    page.locator("textarea").nth(0).fill("Lost new copy")
    lost = {"on": True}

    def lose(route):
        if route.request.method == "POST" and lost["on"]:
            route.fetch()
            route.abort()
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts", lose)
    page.get_by_role("button", name="Save this text as a new separate copy").click()
    page.wait_for_timeout(1100)
    lost["on"] = False
    remember_draft(psql(f"select id from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Lost new copy' order by created_at desc limit 1"), USER_A)
    stored = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Lost new copy'")
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    again = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Lost new copy'")
    note(f"S2 new-lost {channel} stored={stored} retry={again} old={draft_row(copy_id)}")
    if stored != "1" or again != "1":
        fail(f"S2 {channel} a lost response on the new copy created an extra row")
    if "Other tab edit|2|" not in draft_row(copy_id):
        fail(f"S2 {channel} retry of the new copy changed the other editor version")
    context.close()

    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key, hook, width)
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": copy_key, "channel": channel,
        "hook": "Other tab edit", "caption": "", "body": "Other tab edit", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(1200)
    note(f"S2 reload-copy {channel} text={page.locator('textarea').nth(0).input_value()!r} sql={draft_row(copy_id)}")
    if page.locator("textarea").nth(0).input_value() != "Other tab edit" or "Other tab edit|2|" not in draft_row(copy_id):
        fail(f"S2 {channel} reload did not open the changed copy")
    context.close()


def grant_cases(token):
    original = grant_pair()
    note("GRANT original " + original)
    try:
        for start in ("true|true", "true|false", "false|true", "false|false"):
            set_grants(start)
            before = grant_pair()
            try:
                psql("revoke insert on user_content_drafts from service_role")
                denied = grant_pair()
                status, body = api("/api/dashboard/content-drafts", token, "POST", {
                    "editorUserId": USER_A, "clientDraftKey": key("denied-" + start.replace("|", "")),
                    "channel": "posts", "hook": "Denied save", "caption": "", "body": "Denied save",
                    "offerId": OFFER_8, "expectedVersion": None,
                })
                stored = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and client_draft_key='{key('denied-' + start.replace('|', ''))}'")
                note(f"GRANT start={start} denied={denied} status={status} stored={stored}")
                if status < 400 or stored != "0":
                    fail(f"denied save was not rejected for start {start}")
            finally:
                set_grants(before)
            after = grant_pair()
            note(f"GRANT start={start} before={before} after={after}")
            if after != before or before != start:
                fail(f"grants were not restored to {start}")
    finally:
        set_grants(original)
    if grant_pair() != original:
        fail("original grants were not restored")


def hold_first(page, pattern):
    held = {"route": None, "armed": False}

    def handler(route):
        if held["armed"] and held["route"] is None:
            held["armed"] = False
            held["route"] = route
            return
        route.continue_()

    page.route(pattern, handler)
    return held


def release(held):
    if held["route"] is not None:
        held["route"].continue_()
        held["route"] = None


def storage_has(page, text):
    return page.evaluate("(text) => Object.values(sessionStorage).some(value => String(value || '').includes(text))", text)


def editor_text(page, channel):
    if channel == "reels" and page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(200)
    return page.locator("textarea").nth(0).input_value()


def open_conflict(browser, token, channel, draft_id, draft_key, width=1440):
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    open_editor(page, channel, draft_id)
    page.locator("textarea").nth(0).fill("Local conflict text")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    return context, page


def delayed_reload_text(browser, token, channel, draft_id, draft_key, width, delay_at="session", change="text"):
    psql(f"update user_content_drafts set hook='Draft X', body='Draft X', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{draft_id}'")
    context, page = open_conflict(browser, token, channel, draft_id, draft_key, width)
    pattern = "**/api/auth/session" if delay_at == "session" else "**/api/dashboard/content-drafts?*"
    held = hold_first(page, pattern)
    held["armed"] = True
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(400)
    if change == "text":
        page.locator("textarea").nth(0).fill("Sentence after reload click")
        page.wait_for_timeout(400)
    release(held)
    page.wait_for_timeout(1200)
    after = editor_text(page, channel)
    stored = storage_has(page, "Sentence after reload click") if change == "text" else True
    open_editor(page, channel, draft_id)
    reopened = editor_text(page, channel)
    note(f"S1 {delay_at} {change} {channel} {width} after={after!r} stored={stored} reopen={reopened!r} sql={draft_row(draft_id)}")
    if change == "text":
        if after != "Sentence after reload click" or not stored or reopened != "Sentence after reload click":
            fail(f"S1 {channel} delayed {delay_at} reload replaced text written after the click")
    elif after != "Server2":
        fail(f"S1 {channel} reload without a later change did not open the saved draft")
    if "Server2|2|" not in draft_row(draft_id):
        fail(f"S1 {channel} delayed {delay_at} reload changed the server row")
    context.close()


def delayed_session_switch(browser, token, ids):
    psql(f"update user_content_drafts set hook='{RUN} Draft X', body='{RUN} Draft X', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['post-first']}'")
    psql(f"update user_content_drafts set hook='{RUN} Draft Y', body='{RUN} Draft Y', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['other-post']}'")
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    prepare(context, token)
    page = context.new_page()
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['post-first']}")
    posts_search(page)
    choose_camera(page, "Camera Pro 7")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": key("post-first"), "channel": "posts",
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.locator("textarea").nth(0).fill("Local conflict text")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    held = hold_first(page, "**/api/auth/session")
    held["armed"] = True
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(400)
    link, whole = copy_both(page)
    note(f"S1 switch wait link={link}")
    if PRODUCT_7 in link or PRODUCT_7 in whole:
        fail("S1 copied product 7 while the reload session check was still waiting")
    continue_draft(page, RUN + " Draft Y")
    page.locator("textarea").nth(0).fill("Text written in Y")
    release(held)
    page.wait_for_timeout(1400)
    after = page.locator("textarea").nth(0).input_value()
    link2, whole2 = copy_both(page)
    note(f"S1 switch after={after!r} link={link2} sqlY={draft_row(ids['other-post'])}")
    if after != "Text written in Y":
        fail("S1 delayed reload of X replaced the open draft Y")
    expect_link("S1 switch Y", link2, whole2, OFFER_8)
    context.close()


def link_after_failed_or_late_reload(browser, token, ids, mode, y_offer=OFFER_8):
    psql(f"update user_content_drafts set hook='{RUN} Draft X', body='{RUN} Draft X', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['post-first']}'")
    if y_offer:
        psql(f"update user_content_drafts set hook='{RUN} Draft Y', body='{RUN} Draft Y', offer_id='{y_offer}', offer_link='/go/offer/{y_offer}', offer_state='attached', version=1 where id='{ids['other-post']}'")
    else:
        psql(f"update user_content_drafts set hook='{RUN} Draft Y', body='{RUN} Draft Y', offer_id=null, offer_link=null, offer_state='none', version=1 where id='{ids['other-post']}'")
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    prepare(context, token)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['post-first']}")
    posts_search(page)
    choose_camera(page, "Camera Pro 7")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": key("post-first"), "channel": "posts",
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.locator("textarea").nth(0).fill("Local conflict text")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    held = None
    if mode == "503":
        page.route("**/api/dashboard/content-drafts?*", lambda route: route.fulfill(status=503, body="{}") if route.request.method == "GET" else route.continue_())
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(800)
        wait_link, wait_whole = copy_both(page)
        note(f"S2 {mode} wait link={wait_link}")
        if PRODUCT_7 in wait_link or PRODUCT_7 in wait_whole:
            fail(f"S2 {mode} copied product 7 after the failed read")
    elif mode == "abort":
        page.route("**/api/dashboard/content-drafts?*", lambda route: route.abort() if route.request.method == "GET" else route.continue_())
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(800)
    else:
        held = hold_first(page, "**/api/dashboard/content-drafts?*")
        held["armed"] = True
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(400)
        wait_link, wait_whole = copy_both(page)
        note(f"S2 {mode} wait link={wait_link}")
        if PRODUCT_7 in wait_link or PRODUCT_7 in wait_whole:
            fail(f"S2 {mode} copied product 7 while the draft read was waiting")
    if mode == "abort":
        message = page.get_by_text("This draft could not be read. Your text is still here. You can try again.").count()
        note(f"S2 abort errors={errors} message={message} text={page.locator('textarea').nth(0).input_value()!r}")
        if errors or not message or page.locator("textarea").nth(0).input_value() != "Local conflict text":
            fail("S2 aborted reload was not handled with the local text kept")
        page.unroute("**/api/dashboard/content-drafts?*")
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(1200)
        link, whole = copy_both(page)
        note(f"S2 abort retry link={link} text={page.locator('textarea').nth(0).input_value()!r}")
        expect_link("S2 abort retry", link, whole, OFFER_9)
        context.close()
        return
    continue_draft(page, RUN + " Draft Y")
    if held:
        release(held)
        page.wait_for_timeout(1000)
    link, whole = copy_both(page)
    page.locator("textarea").nth(0).fill("Draft Y edited")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(900)
    link2, whole2 = copy_both(page)
    note(f"S2 {mode} Y link={link} saved={link2} sql={draft_row(ids['other-post'])} text={page.locator('textarea').nth(0).input_value()!r}")
    expect_link(f"S2 {mode} Y", link, whole, y_offer or "")
    expect_link(f"S2 {mode} Y saved", link2, whole2, y_offer or "")
    saved = draft_row(ids["other-post"])
    if "Draft Y edited|2|" not in saved or (y_offer and y_offer not in saved) or (not y_offer and "none" not in saved):
        fail(f"S2 {mode} text save changed Y away from its saved product sql={saved}")
    page.unroute("**/api/dashboard/content-drafts?*")
    open_editor(page, "posts", ids["other-post"])
    link3, whole3 = copy_both(page)
    expect_link(f"S2 {mode} Y reopen", link3, whole3, y_offer or "")
    context.close()


def copy_after_failed_reload(browser, token, ids):
    psql(f"update user_content_drafts set hook='{RUN} Draft X', body='{RUN} Draft X', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['post-first']}'")
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    prepare(context, token)
    page = context.new_page()
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['post-first']}")
    posts_search(page)
    choose_camera(page, "Camera Pro 7")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": key("post-first"), "channel": "posts",
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.locator("textarea").nth(0).fill("Local conflict text")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    page.route("**/api/dashboard/content-drafts?*", lambda route: route.fulfill(status=503, body="{}") if route.request.method == "GET" else route.continue_())
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(800)
    page.unroute("**/api/dashboard/content-drafts?*")
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1200)
    link, whole = copy_both(page)
    copy_id = psql(f"select id from user_content_drafts where user_id='{USER_A}' and channel='posts' and hook='Local conflict text' order by created_at desc limit 1")
    remember_draft(copy_id, USER_A)
    note(f"S2 copy-after-503 link={link} sql={draft_row(copy_id) if copy_id else 'none'}")
    if not copy_id or PRODUCT_7 not in draft_row(copy_id):
        fail("S2 confirmed copy after a failed read did not store product 7")
    if PRODUCT_7 not in link or PRODUCT_7 not in whole:
        fail("S2 confirmed copy after a failed read did not copy product 7")
    context.close()


def account_switch(browser, token_a, token_b, ids):
    context = browser.new_context(viewport={"width": 390, "height": 844})
    prepare(context, token_a)
    page = context.new_page()
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['post-8']}")
    page.wait_for_timeout(800)
    context.add_cookies([{"name": "next-auth.session-token", "value": token_b, "url": BASE}])
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    page.wait_for_timeout(900)
    locked = page.get_by_role("button", name="Start this account's editor").count()
    note(f"ACCOUNT switch locked={locked}")
    if not locked:
        fail("account switch did not lock the previous editor")
    status, body = api("/api/dashboard/content-drafts", token_b, "POST", {
        "editorUserId": USER_A, "clientDraftKey": key("post-8"), "channel": "posts",
        "hook": "B write", "caption": "", "body": "B write", "offerId": None, "expectedVersion": 1,
    })
    note(f"ACCOUNT mismatch status={status} error={body.get('error')}")
    if status != 409 or body.get("error") != "EDITOR_SESSION_MISMATCH":
        fail("foreign editorUserId was not rejected")
    context.close()


def hold_fetched(page, pattern):
    held = {"route": None, "response": None, "armed": False, "url": ""}

    def handler(route):
        if held["armed"] and held["route"] is None and route.request.method == "GET":
            held["armed"] = False
            held["url"] = route.request.url
            held["response"] = route.fetch()
            held["route"] = route
            return
        route.continue_()

    page.route(pattern, handler)
    return held


def release_fetched(held):
    if held["route"] is not None:
        held["route"].fulfill(response=held["response"])
        held["route"] = None


def switch_account(context, page, token):
    context.add_cookies([{"name": "next-auth.session-token", "value": token, "url": BASE}])
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    page.wait_for_timeout(900)


def editor_text(page, channel):
    if channel == "reels" and page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(200)
    return page.locator("textarea").nth(0).input_value()


def fill_editor(page, channel, text):
    if channel == "reels" and page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(200)
    page.locator("textarea").nth(0).fill(text)


def late_account_response(browser, token_a, token_b, channel, width, hold_at, release_before_switch=False, choose_b=False):
    a_key = key(channel + "-late-a-" + hold_at + ("-early" if release_before_switch else "") + ("-choose" if choose_b else "") + str(width))
    b_key = key(channel + "-late-b-" + hold_at + ("-early" if release_before_switch else "") + ("-choose" if choose_b else "") + str(width))
    a_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{a_key}', '{channel}', 'A open', 'Caption A', 'Body openA', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      returning id;
    """)
    b_title = RUN + " B chosen " + channel + str(width)
    b_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state, version)
      values ('{USER_B}', '{b_key}', '{channel}', '{b_title}', '', '{b_title}', 'none', 1)
      returning id;
    """)
    remember_draft(a_id, USER_A)
    remember_draft(b_id, USER_B)
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token_b)
    page = context.new_page()
    open_editor(page, channel, b_id)
    fill_editor(page, channel, "B current text local")
    page.wait_for_timeout(400)
    switch_account(context, page, token_a)
    page.get_by_role("button", name="Start this account's editor").click()
    page.wait_for_timeout(800)
    open_editor(page, channel, a_id)
    fill_editor(page, channel, "A local")
    api("/api/dashboard/content-drafts", token_a, "POST", {
        "editorUserId": USER_A, "clientDraftKey": a_key, "channel": channel,
        "hook": "A second tab", "caption": "Caption A", "body": "Body openA",
        "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    pattern = "**/api/auth/session" if hold_at == "session" else "**/api/dashboard/content-drafts?*"
    held = hold_fetched(page, pattern)
    held["armed"] = True
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(700)
    fetched = held["response"] is not None
    if hold_at == "draft":
        body = held["response"].text() if held["response"] is not None else ""
        fetched = fetched and a_id in held["url"] and "A second tab" in body
        if not fetched:
            fail(f"S1 {channel} {width} did not hold a draft read made as A")
    if release_before_switch:
        release_fetched(held)
        page.wait_for_timeout(800)
    switch_account(context, page, token_b)
    page.get_by_role("button", name="Start this account's editor").click()
    page.wait_for_timeout(900)
    page.locator("textarea").nth(0).wait_for(timeout=10000)
    if choose_b:
        page.locator("#my-drafts li").filter(has_text=b_title).get_by_role("button", name="Continue editing").click()
        page.wait_for_timeout(1000)
        fill_editor(page, channel, "Bluebird edited")
    before = editor_text(page, channel)
    if not release_before_switch:
        release_fetched(held)
        page.wait_for_timeout(1200)
    after = editor_text(page, channel)
    whole = ""
    if channel == "posts":
        page.evaluate("window.__copied = ''")
        page.get_by_role("button", name="Copy entire post").click()
        page.wait_for_timeout(200)
        whole = page.evaluate("window.__copied || ''")
    session = page.evaluate("""async () => {
      const res = await fetch('/api/auth/session', { cache: 'no-store' });
      const body = await res.json();
      return body && body.user && (body.user.aa_uid || body.user.id) || '';
    }""")
    owned = page.evaluate("""(user) => Object.entries(sessionStorage).filter(([key]) => key.includes(user)).map(([, value]) => String(value || '')).join('\\n')""", USER_B)
    stored_a = "A second tab" in owned or "Body openA" in owned
    stored_b = ("Bluebird edited" if choose_b else "B current text local") in owned
    opened = page.evaluate("""() => {
      const raw = Object.values(sessionStorage).join('\\n');
      return raw;
    }""")
    notice = page.get_by_text("The saved draft is open again.").count()
    note(f"S1 late {channel} {width} hold={hold_at} early={release_before_switch} choose={choose_b} fetchedA={fetched} session={session} before={before!r} after={after!r} storedB={stored_b} storedA={stored_a} notice={notice} wholeA={'Body openA' in whole or 'A second tab' in whole}")
    expected = "Bluebird edited" if choose_b else "B current text local"
    if after != expected or before != expected:
        fail(f"S1 {channel} late A response changed B's editor")
    if "Body openA" in whole or "A second tab" in whole or OFFER_9 in whole:
        fail(f"S1 {channel} copied A text or product after the account switch")
    if session != USER_B:
        fail(f"S1 {channel} session was not B after the late response")
    if stored_a or not stored_b:
        fail(f"S1 {channel} tab storage was not kept as B's text")
    if b_id not in owned or a_id in owned:
        fail(f"S1 {channel} current draft id left B's draft")
    if notice:
        fail(f"S1 {channel} showed A's reload message after the account switch")
    fill_editor(page, channel, expected + " saved")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1000)
    sql_b = draft_row(b_id)
    note(f"S1 late save sqlB={sql_b} sqlA={draft_row(a_id)}")
    if expected + " saved" not in sql_b or USER_A in sql_b:
        fail(f"S1 {channel} B save did not stay on B's draft")
    open_editor(page, channel, b_id)
    if editor_text(page, channel) != expected + " saved":
        fail(f"S1 {channel} reopening B did not show B's saved text")
    context.close()


def two_concurrent_reloads(browser, token, channel, width):
    draft_key = key(channel + "-concurrent-" + str(width))
    draft_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{draft_key}', '{channel}', 'Draft X', '', 'Draft X', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      returning id;
    """)
    remember_draft(draft_id, USER_A)
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    open_editor(page, channel, draft_id)
    fill_editor(page, channel, "Local1")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    held = hold_fetched(page, "**/api/dashboard/content-drafts?*")
    held["armed"] = True
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(700)
    first_held = held["response"] is not None
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(1200)
    mid = editor_text(page, channel)
    release_fetched(held)
    page.wait_for_timeout(1200)
    after = editor_text(page, channel)
    link, whole = ("", "")
    if channel == "posts":
        link, whole = copy_both(page)
    sql = draft_row(draft_id)
    note(f"S2A concurrent {channel} {width} first_held={first_held} mid={mid!r} after={after!r} link={link} sql={sql}")
    if not first_held or mid != "Server2" or after != "Server2":
        fail(f"S2A {channel} two concurrent reloads did not keep the saved draft")
    if channel == "posts" and (OFFER_9 not in link or OFFER_9 not in whole or OFFER_8 in link):
        fail(f"S2A posts concurrent reload copied the wrong product")
    if "Server2|2|" not in sql or OFFER_9 not in sql:
        fail(f"S2A {channel} concurrent reload changed SQL sql={sql}")
    context.close()


def replace_during_held_reload(browser, token, channel, width, product="vault8", hold_at="draft"):
    draft_key = key(channel + "-replace-" + product + hold_at + str(width))
    draft_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{draft_key}', '{channel}', 'Draft X', '', 'Draft X', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      returning id;
    """)
    remember_draft(draft_id, USER_A)
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    page.on("dialog", lambda dialog: dialog.accept())
    open_editor(page, channel, draft_id)
    if product == "seven" and channel == "posts":
        posts_search(page)
        choose_camera(page, "Camera Pro 7")
    fill_editor(page, channel, "Local1")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    pattern = "**/api/auth/session" if hold_at == "session" else "**/api/dashboard/content-drafts?*"
    held = hold_fetched(page, pattern)
    held["armed"] = True
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(700)
    page.get_by_role("button", name="Replace the newer saved version").click()
    page.wait_for_timeout(1200)
    release_fetched(held)
    page.wait_for_timeout(1200)
    after = editor_text(page, channel)
    link, whole = ("", "")
    if channel == "posts":
        link, whole = copy_both(page)
    sql_mid = draft_row(draft_id)
    fill_editor(page, channel, "Local1 edited")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1000)
    sql_after = draft_row(draft_id)
    expect_offer = PRODUCT_7 if product == "seven" else OFFER_8
    note(f"S2A {channel} {width} {product} after={after!r} link={link} sql_mid={sql_mid} sql_after={sql_after}")
    if after != "Local1":
        fail(f"S2A {channel} late reload replaced the confirmed local text")
    if channel == "posts" and (expect_offer not in link or expect_offer not in whole or OFFER_9 in link or OFFER_9 in whole):
        fail(f"S2A posts late reload copied the old product")
    if "Local1|3|" not in sql_mid or expect_offer not in sql_mid:
        fail(f"S2A {channel} confirmed replace did not store version 3")
    if "Local1 edited|4|" not in sql_after or expect_offer not in sql_after:
        fail(f"S2A {channel} next save did not continue from version 3 sql={sql_after}")
    context.close()


def link_after_failed_reload_replace(browser, token, mode, choice):
    draft_key = key("posts-link-" + mode + "-" + choice)
    start_offer = "null, null, 'none'" if choice == "none" else f"'{OFFER_8}', '/go/offer/{OFFER_8}', 'attached'"
    draft_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{draft_key}', 'posts', 'Draft X', '', 'Draft X', {start_offer}, 1)
      returning id;
    """)
    remember_draft(draft_id, USER_A)
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    prepare(context, token)
    page = context.new_page()
    page.on("dialog", lambda dialog: dialog.accept())
    open_editor(page, "posts", draft_id)
    fill_editor(page, "posts", "Local1")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": "posts",
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    held = None
    if mode == "503":
        page.route("**/api/dashboard/content-drafts?*", lambda route: route.fulfill(status=503, body="{}") if route.request.method == "GET" else route.continue_())
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(800)
        page.unroute("**/api/dashboard/content-drafts?*")
    elif mode == "abort":
        page.route("**/api/dashboard/content-drafts?*", lambda route: route.abort() if route.request.method == "GET" else route.continue_())
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(800)
        page.unroute("**/api/dashboard/content-drafts?*")
    else:
        held = hold_fetched(page, "**/api/dashboard/content-drafts?*")
        held["armed"] = True
        page.get_by_role("button", name="Reload saved draft").click()
        page.wait_for_timeout(500)
    blocked_link, blocked_whole = copy_both(page)
    note(f"S2B {mode} {choice} blocked link={blocked_link}")
    if OFFER_8 in blocked_link or OFFER_8 in blocked_whole or OFFER_9 in blocked_link or PRODUCT_7 in blocked_whole:
        fail(f"S2B {mode} {choice} copied a product while the reload result was uncertain")
    if choice == "vault":
        page.get_by_role("button", name="Offer 4").click()
        page.wait_for_timeout(400)
        expect_offer = OFFER_4
    elif choice == "search":
        posts_search(page)
        choose_camera(page, "Camera Pro 7")
        expect_offer = PRODUCT_7
    elif choice == "none":
        expect_offer = ""
    else:
        expect_offer = OFFER_8
    page.get_by_role("button", name="Replace the newer saved version").click()
    page.wait_for_timeout(1200)
    if held:
        release_fetched(held)
        page.wait_for_timeout(1000)
    link, whole = copy_both(page)
    fill_editor(page, "posts", "Local1 edited")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1000)
    link2, whole2 = copy_both(page)
    sql = draft_row(draft_id)
    note(f"S2B {mode} {choice} link={link} saved={link2} sql={sql}")
    expect_link(f"S2B {mode} {choice}", link, whole, expect_offer)
    expect_link(f"S2B {mode} {choice} saved", link2, whole2, expect_offer)
    if "Local1 edited|4|" not in sql or (expect_offer and expect_offer not in sql) or (not expect_offer and "|none|" not in sql and not sql.endswith("|none") and "none" not in sql):
        fail(f"S2B {mode} {choice} did not keep the confirmed product sql={sql}")
    context.close()


OLDER_DRAFTS = [
    ("0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a01", USER_A, "draft-posts-older-local1", "posts", "Local1"),
    ("0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a02", USER_A, "draft-reels-older-copy", "reels", "Another copy"),
    ("0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a03", USER_B, "prior-keep-other-title", "posts", "Keep other title"),
    ("0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a04", USER_A, "prior-unrelated-local1", "posts", "Local1"),
    ("0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a05", OUTSIDE, "prior-outside-control", "posts", "Outside control"),
]
OLDER_OFFER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
OLDER_OFFER_OUT = "abababab-abab-4aba-8aba-abababababab"


def plant_older_rows():
    psql(f"insert into auth.users (id) values ('{USER_A}'), ('{USER_B}'), ('{OUTSIDE}') on conflict do nothing;")
    for draft_id, user_id, draft_key, channel, hook in OLDER_DRAFTS:
        psql(
            "insert into user_content_drafts (id, user_id, client_draft_key, channel, hook, caption, body, offer_state, version) "
            f"values ('{draft_id}', '{user_id}', '{draft_key}', '{channel}', '{hook}', '', '{hook}', 'none', 1) "
            "on conflict (id) do nothing"
        )
    psql(
        "insert into user_offers (id, user_id, source, title, is_primary, affiliate_link) values "
        f"('{OLDER_OFFER_B}', '{USER_B}', 'byo', 'Older B offer', false, '/go/offer/older-b'), "
        f"('{OLDER_OFFER_OUT}', '{OUTSIDE}', 'byo', 'Older outside offer', false, '/go/offer/older-out') "
        "on conflict (id) do nothing"
    )


def prove_collision_aborts():
    reused = "k12-reuse"
    planted = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state, version)
      values ('{USER_A}', '{reused}-post-first', 'posts', 'Existing original', '', 'Existing original', 'none', 1)
      returning id;
    """)
    env = os.environ.copy()
    env["AUTOAFFI_BEHAVIOR_RUN"] = reused
    env["AUTOAFFI_BEHAVIOR_BASE"] = BASE
    env["AUTOAFFI_COLLISION_ONLY"] = "1"
    result = subprocess.run([sys.executable, os.path.abspath(__file__)], env=env, capture_output=True, text=True)
    after = psql(f"select hook || '|' || version from user_content_drafts where id='{planted}'")
    note(f"S3 reused status={result.returncode} after={after} out={result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ''}")
    if result.returncode != 2 or "reserved draft key already exists" not in result.stdout or after != "Existing original|1":
        fail("a reused draft key was not protected")
    psql(f"delete from user_content_drafts where id='{planted}'")
    psql(f"""
      insert into user_offers (id, user_id, source, title, is_primary, affiliate_link)
      values ('{OFFER_8}', '{USER_B}', 'byo', 'B reserved offer', false, '/go/offer/b-reserved')
    """)
    result = subprocess.run([sys.executable, os.path.abspath(__file__)], env=env, capture_output=True, text=True)
    offer_after = psql(f"select user_id || '|' || title from user_offers where id='{OFFER_8}'")
    note(f"S3 offer collision status={result.returncode} after={offer_after}")
    if result.returncode != 2 or "reserved offer id already exists" not in result.stdout or offer_after != USER_B + "|B reserved offer":
        fail("an offer id collision was not protected")
    psql(f"delete from user_offers where id='{OFFER_8}' and user_id='{USER_B}'")


def wait_held(page, held, label):
    deadline = time.time() + 20
    while time.time() < deadline:
        if held["route"] is not None:
            return
        page.wait_for_timeout(50)
    fail(label + " was not held")


def tab_store(page, channel):
    return page.evaluate(
        """(channel) => sessionStorage.getItem('autoaffi_unsaved_work_11111111-1111-4111-8111-111111111111_' + channel) || ''""",
        channel,
    )


def confirmed_replace_during_held_read(browser, token, channel, width, product, order):
    start_offer = None if product == "none" else OFFER_8
    draft_key = key(channel + "-k12-" + product + "-" + order + "-" + str(width))
    if start_offer:
        offer_sql = f"'{start_offer}', '/go/offer/{start_offer}', 'attached'"
    else:
        offer_sql = "null, null, 'none'"
    draft_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{draft_key}', '{channel}', 'Draft X', '', 'Draft X', {offer_sql}, 1)
      returning id;
    """)
    remember_draft(draft_id, USER_A)
    expect_offer = OFFER_4 if product == "four" else ("" if product == "none" else OFFER_8)
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = []

    def on_response(response):
        if response.request.method == "POST" and response.url.rstrip("/").endswith("/api/dashboard/content-drafts"):
            posts.append({"status": response.status, "body": response.request.post_data or ""})

    page.on("response", on_response)
    open_editor(page, channel, draft_id)
    fill_editor(page, channel, "Local1")
    if product == "four":
        page.get_by_role("button", name="Offer 4").click()
        page.wait_for_timeout(400)
    status, _ = api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Save changes").click()
    page.get_by_role("button", name="Reload saved draft").wait_for(timeout=10000)
    if status != 200 or not any(item["status"] == 409 for item in posts):
        fail(f"K12 {channel} {width} {product} {order} did not get a real version conflict")
    draft_hold = hold_fetched(page, "**/api/dashboard/content-drafts?*")
    draft_hold["armed"] = True
    page.get_by_role("button", name="Reload saved draft").click()
    wait_held(page, draft_hold, f"K12 {channel} draft read")
    if order == "cancel":
        page.once("dialog", lambda dialog: dialog.dismiss())
        page.get_by_role("button", name="Replace the newer saved version").click()
        page.wait_for_timeout(400)
        release_fetched(draft_hold)
        page.wait_for_timeout(1000)
        text = editor_text(page, channel)
        sql = draft_row(draft_id)
        note(f"K12 cancel {channel} {width} text={text!r} sql={sql} store={tab_store(page, channel)}")
        if text != "Server2" or "|2|" not in sql or OFFER_9 not in sql:
            fail(f"K12 cancel {channel} changed the reloaded choice text={text!r} sql={sql}")
        context.close()
        return
    session_hold = hold_fetched(page, "**/api/auth/session")
    session_hold["armed"] = True
    page.once("dialog", lambda dialog: dialog.accept())
    if order == "fail":
        page.route("**/api/dashboard/content-drafts", lambda route: route.abort() if route.request.method == "POST" else route.continue_())
    page.get_by_role("button", name="Replace the newer saved version").click()
    wait_held(page, session_hold, f"K12 {channel} replace session")
    if any('"expectedVersion":2' in item["body"] or '"expectedVersion": 2' in item["body"] for item in posts):
        fail(f"K12 {channel} replace posted before its session check finished")
    if order == "replace-first":
        release_fetched(session_hold)
        page.wait_for_timeout(1200)
        release_fetched(draft_hold)
        page.wait_for_timeout(1000)
    else:
        release_fetched(draft_hold)
        page.wait_for_timeout(1000)
        mid = editor_text(page, channel)
        if mid != "Local1":
            fail(f"K12 {channel} {width} {product} late read replaced the confirmed local text mid={mid!r}")
        if channel == "posts":
            link, whole = copy_both(page)
            if OFFER_9 in link or OFFER_9 in whole or (link and expect_offer and expect_offer not in link):
                fail(f"K12 posts copied an unconfirmed link while replace waited link={link} whole={whole}")
            if not expect_offer and (link or "Link:" in whole):
                fail(f"K12 posts copied a link while replace waited and the draft has none link={link}")
        release_fetched(session_hold)
        page.wait_for_timeout(1200)
    if order == "fail":
        text = editor_text(page, channel)
        sql = draft_row(draft_id)
        note(f"K12 fail {channel} text={text!r} sql={sql} conflict={page.get_by_role('button', name='Reload saved draft').count()}")
        if text != "Local1" or "|2|" not in sql:
            fail(f"K12 failed replace lost the local text or changed SQL text={text!r} sql={sql}")
        if page.get_by_role("button", name="Replace the newer saved version").count() == 0:
            fail(f"K12 failed replace did not leave another choice")
        context.close()
        return
    text = editor_text(page, channel)
    sql = draft_row(draft_id)
    store = tab_store(page, channel)
    note(f"K12 {channel} {width} {product} {order} text={text!r} sql={sql} store={store}")
    if text != "Local1":
        fail(f"K12 {channel} confirmed replace did not keep Local1 text={text!r}")
    if "Local1|3|" not in sql or (expect_offer and expect_offer not in sql) or (not expect_offer and OFFER_8 in sql):
        fail(f"K12 {channel} confirmed replace did not store version 3 with the chosen product sql={sql}")
    if channel == "posts":
        link, whole = copy_both(page)
        expect_link(f"K12 {channel} {width} {product} {order}", link, whole, expect_offer)
        if OFFER_9 in link or OFFER_9 in whole:
            fail(f"K12 posts copied product 9 after the confirmed replace")
    fill_editor(page, channel, "Edit4")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1200)
    sql_after = draft_row(draft_id)
    note(f"K12 Edit4 {channel} {width} {product} {order} posts={posts[-1] if posts else None} sql={sql_after}")
    if "Edit4|4|" not in sql_after or (expect_offer and expect_offer not in sql_after) or OFFER_9 in sql_after:
        fail(f"K12 {channel} next save did not keep version 4 and the chosen product sql={sql_after}")
    context.close()


def post_save_session_failure(browser, token, channel, width, mode):
    draft_key = key(channel + "-k12-savefail-" + mode + "-" + str(width))
    draft_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{draft_key}', '{channel}', 'Draft X', '', 'Draft X', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      returning id;
    """)
    remember_draft(draft_id, USER_A)
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = []
    armed = {"on": False, "hits": 0}

    def on_request(request):
        if request.method == "POST" and request.url.rstrip("/").endswith("/api/dashboard/content-drafts"):
            armed["on"] = True

    def on_response(response):
        if response.request.method == "POST" and response.url.rstrip("/").endswith("/api/dashboard/content-drafts"):
            posts.append({"status": response.status, "body": response.request.post_data or ""})

    def fail_session(route):
        if armed["on"] and route.request.method == "GET":
            armed["hits"] += 1
            armed["on"] = False
            if mode == "503":
                route.fulfill(status=503, body="{}")
            else:
                route.abort()
            return
        route.continue_()

    page.on("request", on_request)
    page.on("response", on_response)
    page.route("**/api/auth/session", fail_session)
    open_editor(page, channel, draft_id)
    fill_editor(page, channel, "Local1")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1500)
    text = editor_text(page, channel)
    body = page.locator("body").inner_text()
    sql = draft_row(draft_id)
    note(f"K12 savefail {channel} {width} {mode} hits={armed['hits']} text={text!r} sql={sql} posts={posts}")
    if text != "Local1" or "Local1|2|" not in sql:
        fail(f"K12 savefail {channel} lost the saved text or SQL text={text!r} sql={sql}")
    if "Check saved draft" not in body and "could not be confirmed" not in body:
        fail(f"K12 savefail {channel} gave no recovery message")
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1200)
    recovered = page.locator("body").inner_text()
    if "Saved to My drafts" not in recovered:
        fail(f"K12 savefail {channel} did not reconcile the saved draft")
    if len([item for item in posts if item["status"] == 200]) != 1:
        fail(f"K12 savefail {channel} wrote again while reconciling posts={posts}")
    fill_editor(page, channel, "Edit4")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1200)
    sql_after = draft_row(draft_id)
    note(f"K12 savefail next {channel} {width} {mode} sql={sql_after} posts={posts}")
    if "Edit4|3|" not in sql_after:
        fail(f"K12 savefail {channel} next save did not continue from the reconciled version sql={sql_after}")
    context.close()


def full_row(draft_id):
    if not draft_id:
        return ""
    return psql(
        "select id || '|' || client_draft_key || '|' || channel || '|' || hook || '|' || version || '|' || coalesce(offer_id::text,'') || '|' || body from user_content_drafts where id='"
        + draft_id + "'"
    )


def count_key(draft_key):
    return psql(f"select count(*) from user_content_drafts where client_draft_key='{draft_key}'")


def click_save(page):
    button = page.get_by_role("button", name="Save changes")
    if button.count() == 0:
        button = page.get_by_role("button", name="Save for later")
    button.first.click()


def watch_posts(page):
    posts = []

    def on_response(response):
        if response.request.method == "POST" and response.url.rstrip("/").endswith("/api/dashboard/content-drafts"):
            posts.append({"status": response.status, "body": response.request.post_data or ""})

    page.on("response", on_response)
    return posts


def install_session_gate(page, mode):
    gate = {"fail_next": False, "hits": 0}

    def fail_session(route):
        if gate["fail_next"] and route.request.method == "GET":
            gate["fail_next"] = False
            gate["hits"] += 1
            if mode == "503":
                route.fulfill(status=503, body="{}")
            else:
                route.abort()
            return
        route.continue_()

    page.route("**/api/auth/session", fail_session)
    return gate


def hold_next_post(page):
    held = {"route": None, "response": None, "armed": False}

    def handler(route):
        if held["armed"] and held["route"] is None and route.request.method == "POST":
            held["armed"] = False
            held["response"] = route.fetch()
            held["route"] = route
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts", handler)
    return held


def insert_pair(channel, label):
    x_key = key(label + "-existing")
    y_key = key(label + "-other")
    y_title = "Other " + label
    x_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{x_key}', '{channel}', 'X first', '', 'X first', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      returning id;
    """)
    y_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{y_key}', '{channel}', '{y_title}', '', '{y_title}', '{OFFER_4}', '/go/offer/{OFFER_4}', 'attached', 1)
      returning id;
    """)
    remember_draft(x_id, USER_A)
    remember_draft(y_id, USER_A)
    return x_id, y_id, x_key, y_key, y_title


def x_unchanged(row, channel):
    body = "X first" if channel == "posts" else "Edited"
    return f"|{channel}|Edited|2|{OFFER_8}|{body}" in row


def expect_x_unchanged(label, x_id, channel):
    row = full_row(x_id)
    note(f"{label} x={row}")
    if not x_unchanged(row, channel):
        fail(f"{label} changed X row={row}")
    return row


def reopen_without_tab(browser, token, channel, draft_id, width):
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    open_editor(page, channel, draft_id)
    text = editor_text(page, channel)
    context.close()
    return text


def arm_after_post(page, gate):
    state = {"used": False}

    def on_request(request):
        if state["used"]:
            return
        if request.method == "POST" and request.url.rstrip("/").endswith("/api/dashboard/content-drafts"):
            state["used"] = True
            gate["fail_next"] = True

    page.on("request", on_request)


def uncertain_existing(page, channel, mode):
    gate = install_session_gate(page, mode)
    arm_after_post(page, gate)
    fill_editor(page, channel, "Edited")
    click_save(page)
    page.get_by_role("button", name="Check saved draft").wait_for(timeout=10000)
    return gate


def move_to_target(page, channel, target, y_title):
    if target == "continue":
        continue_draft(page, y_title)
        fill_editor(page, channel, "Changed other")
        return ""
    if target == "new":
        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="New draft").click()
        page.wait_for_timeout(500)
        fill_editor(page, channel, "Changed other")
        return ""
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1500)
    fill_editor(page, channel, "Changed other")
    return editor_text(page, channel)


def two_saves(page, posts):
    results = []
    for _ in range(2):
        before = len(posts)
        click_save(page)
        page.wait_for_timeout(1400)
        results.append(posts[before:])
    return results


def case_switch(browser, token, channel, width, mode, target, timing):
    label = f"K13 {channel} {width} {mode} {target} {timing}"
    x_id, y_id, x_key, y_key, y_title = insert_pair(channel, f"{channel}-{width}-{mode}-{target}-{timing}")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = watch_posts(page)
    open_editor(page, channel, x_id)
    copy_id = ""
    if timing == "before":
        held = hold_next_post(page)
        gate = install_session_gate(page, mode)
        fill_editor(page, channel, "Edited")
        held["armed"] = True
        click_save(page)
        wait_held(page, held, label + " post")
        move_to_target(page, channel, target, y_title)
        gate["fail_next"] = True
        release_fetched(held)
        page.wait_for_timeout(1200)
        note(f"{label} held-post hits={gate['hits']} x={full_row(x_id)} text={editor_text(page, channel)!r}")
    elif timing == "during":
        uncertain_existing(page, channel, mode)
        held = hold_fetched(page, "**/api/dashboard/content-drafts**")
        held["armed"] = True
        page.get_by_role("button", name="Check saved draft").click()
        wait_held(page, held, label + " read")
        move_to_target(page, channel, target, y_title)
        release_fetched(held)
        page.wait_for_timeout(800)
        note(f"{label} held-read url={held['url']} text={editor_text(page, channel)!r}")
    else:
        uncertain_existing(page, channel, mode)
        move_to_target(page, channel, target, y_title)
    writes = two_saves(page, posts)
    text = editor_text(page, channel)
    body = page.locator("body").inner_text()
    x_row = full_row(x_id)
    y_row = full_row(y_id)
    note(f"{label} writes={writes} text={text!r} saved={'Saved to My drafts' in body} earlier={'Your earlier version is saved' in body} x={x_row} y={y_row} store={tab_store(page, channel)}")
    if not x_unchanged(x_row, channel):
        fail(f"{label} wrote over X row={x_row}")
    flat = json.dumps(writes)
    if x_key in flat:
        fail(f"{label} sent X key in a later save writes={writes}")
    y_version = y_row.split("|")[4] if y_row.count("|") >= 5 else ""
    if target == "continue":
        if y_key not in flat or y_version == "1" or "Changed other" not in y_row or OFFER_4 not in y_row:
            fail(f"{label} did not save Changed other onto Y writes={writes} y={y_row}")
    elif y_version != "1" or OFFER_4 not in y_row or y_title not in y_row:
        fail(f"{label} changed Y row={y_row}")
    elif target == "new":
        created = psql(f"select id || '|' || client_draft_key || '|' || hook || '|' || version || '|' || coalesce(offer_id::text,'') from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Changed other' and id not in ('{x_id}','{y_id}') order by updated_at desc limit 1")
        note(f"{label} new={created}")
        if not created or created.split("|")[1] == x_key:
            fail(f"{label} did not create a separate draft created={created}")
        else:
            remember_draft(created.split("|")[0], USER_A)
            opened = reopen_without_tab(browser, token, channel, created.split("|")[0], width)
            note(f"{label} reopen-new={opened!r}")
            if opened != "Changed other":
                fail(f"{label} reopened new draft as {opened!r}")
    else:
        copies = psql(f"select id || '|' || client_draft_key || '|' || hook || '|' || version from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and id not in ('{x_id}','{y_id}') and hook='Changed other' order by updated_at desc limit 1")
        note(f"{label} copy={copies}")
        if not copies:
            fail(f"{label} copy did not stay separate")
        else:
            copy_id = copies.splitlines()[-1].split("|")[0]
            remember_draft(copy_id, USER_A)
            opened = reopen_without_tab(browser, token, channel, copy_id, width)
            note(f"{label} reopen-copy={opened!r}")
            if opened != "Changed other":
                fail(f"{label} reopened copy as {opened!r}")
    opened_x = reopen_without_tab(browser, token, channel, x_id, width)
    note(f"{label} reopen-x={opened_x!r}")
    if opened_x != "Edited":
        fail(f"{label} reopened X as {opened_x!r}")
    context.close()


def case_visible_change(browser, token, channel, width, change, when, action):
    label = f"K13 visible {channel} {width} {change} {when} {action}"
    x_id, y_id, x_key, y_key, y_title = insert_pair(channel, f"{channel}-{width}-{change}-{when}-{action}")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = watch_posts(page)
    open_editor(page, channel, x_id)
    uncertain_existing(page, channel, "503")
    held = None
    if when == "during":
        held = hold_fetched(page, "**/api/dashboard/content-drafts**")
        held["armed"] = True
        page.get_by_role("button", name="Check saved draft").click()
        wait_held(page, held, label + " read")
    if change == "text":
        fill_editor(page, channel, "Edited still more")
    else:
        page.get_by_role("button", name="Offer 4").first.click()
        page.wait_for_timeout(400)
    if held:
        release_fetched(held)
        page.wait_for_timeout(900)
    before = len(posts)
    if action == "check":
        if when != "during":
            page.get_by_role("button", name="Check saved draft").click()
            page.wait_for_timeout(1200)
    else:
        click_save(page)
        page.wait_for_timeout(1200)
    text = editor_text(page, channel)
    body = page.locator("body").inner_text()
    link, whole = ("", "")
    if channel == "posts":
        link, whole = copy_both(page)
    note(f"{label} posts={posts[before:]} text={text!r} body_has_saved={'Saved to My drafts' in body} earlier={'Your earlier version is saved' in body} link={link} whole={whole[:180]!r} sql={full_row(x_id)} store={tab_store(page, channel)}")
    if posts[before:]:
        fail(f"{label} wrote during the check posts={posts[before:]}")
    if "Saved to My drafts" in body:
        fail(f"{label} confirmed the newer visible content")
    if "Your earlier version is saved" not in body:
        fail(f"{label} did not keep the newer change marked unsaved")
    if change == "text" and text != "Edited still more":
        fail(f"{label} lost the newer text text={text!r}")
    if not x_unchanged(full_row(x_id), channel):
        fail(f"{label} changed SQL sql={full_row(x_id)}")
    before = len(posts)
    click_save(page)
    page.wait_for_timeout(1400)
    saved = full_row(x_id)
    note(f"{label} follow-up posts={posts[before:]} sql={saved}")
    if change == "text" and "Edited still more|3|" not in saved:
        fail(f"{label} follow-up did not save the newer text sql={saved}")
    if change == "product" and (OFFER_4 not in saved or "|3|" not in saved):
        fail(f"{label} follow-up did not save product 4 sql={saved}")
    if y_id not in "" and OFFER_4 not in full_row(y_id):
        fail(f"{label} changed the other draft")
    context.close()


def case_reopen_same_tab(browser, token, channel, width):
    label = f"K13 reopen {channel} {width}"
    x_id, y_id, x_key, y_key, y_title = insert_pair(channel, f"{channel}-{width}-reopen")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = watch_posts(page)
    open_editor(page, channel, x_id)
    uncertain_existing(page, channel, "503")
    before = len(posts)
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1200)
    store = page.evaluate(
        """(draftId) => {
          const out = {};
          for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key && key.indexOf('autoaffi_unsaved_work_') === 0) out[key] = sessionStorage.getItem(key);
          }
          return out;
        }""",
        x_id,
    )
    list_text = page.locator("#my-drafts li").filter(has_text="Edited").count()
    note(f"{label} checked posts={posts[before:]} saved={'Saved to My drafts' in page.locator('body').inner_text()} list={list_text} store={store} sql={full_row(x_id)}")
    if posts[before:]:
        fail(f"{label} check wrote posts={posts[before:]}")
    if any(x_id in (value or "") and '"version":1' in (value or "") for value in store.values()):
        fail(f"{label} left a version 1 local record store={store}")
    if list_text < 1:
        fail(f"{label} did not refresh My drafts")
    open_editor(page, channel, x_id)
    page.wait_for_timeout(700)
    conflict = page.get_by_role("button", name="Reload saved draft").count()
    disabled = page.get_by_role("button", name="Save changes").is_disabled()
    note(f"{label} same-tab text={editor_text(page, channel)!r} conflict={conflict} disabled={disabled}")
    if conflict or disabled or editor_text(page, channel) != "Edited":
        fail(f"{label} showed a false conflict")
    fill_editor(page, channel, "Edit next")
    before = len(posts)
    click_save(page)
    page.wait_for_timeout(1400)
    saved = full_row(x_id)
    note(f"{label} next posts={posts[before:]} sql={saved}")
    if not posts[before:] or '"expectedVersion":2' not in posts[before:][0]["body"] or "Edit next|3|" not in saved:
        fail(f"{label} next save did not use version 2 sql={saved} posts={posts[before:]}")
    if "|1|" not in full_row(y_id) or OFFER_4 not in full_row(y_id):
        fail(f"{label} changed Y")
    context.close()


def case_failed_then_newer(browser, token, channel, width):
    label = f"K13 check-edge {channel} {width}"
    x_id, y_id, x_key, y_key, y_title = insert_pair(channel, f"{channel}-{width}-edge")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = watch_posts(page)
    open_editor(page, channel, x_id)
    uncertain_existing(page, channel, "abort")
    failed = {"left": 1}

    def fail_read(route):
        if failed["left"] and route.request.method == "GET" and x_id in route.request.url:
            failed["left"] -= 1
            route.abort()
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts**", fail_read)
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1000)
    body = page.locator("body").inner_text()
    note(f"{label} failed text={editor_text(page, channel)!r} check={page.get_by_role('button', name='Check saved draft').count()} body={body[:240]!r} sql={full_row(x_id)}")
    if "could not be checked" not in body or editor_text(page, channel) != "Edited" or not x_unchanged(full_row(x_id), channel):
        fail(f"{label} failed check did not keep the draft")
    page.unroute("**/api/dashboard/content-drafts**")
    before = len(posts)
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1200)
    if "Saved to My drafts" not in page.locator("body").inner_text() or posts[before:]:
        fail(f"{label} retry did not confirm without writing posts={posts[before:]}")
    psql(f"update user_content_drafts set hook='Server newer', body='Server newer', version=3 where id='{x_id}'")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(800)
    # The confirmed check cleared the pending recovery, so this save is a real write and should receive 409.
    note(f"{label} after-confirm posts={posts} sql={full_row(x_id)} text={editor_text(page, channel)!r}")
    context.close()
    x_id, y_id, x_key, y_key, y_title = insert_pair(channel, f"{channel}-{width}-newer")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = watch_posts(page)
    open_editor(page, channel, x_id)
    uncertain_existing(page, channel, "503")
    psql(f"update user_content_drafts set hook='Server newer', body='Server newer', version=3 where id='{x_id}'")
    before = len(posts)
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1200)
    body = page.locator("body").inner_text()
    note(f"{label} newer posts={posts[before:]} text={editor_text(page, channel)!r} conflict={'another tab' in body} sql={full_row(x_id)}")
    if posts[before:] or "another tab" not in body or editor_text(page, channel) != "Edited" or "Server newer|3|" not in full_row(x_id):
        fail(f"{label} newer server version was not kept as a conflict")
    context.close()


def case_overlap(browser, token, channel, width):
    label = f"K13 overlap {channel} {width}"
    x_id, y_id, x_key, y_key, y_title = insert_pair(channel, f"{channel}-{width}-overlap")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = watch_posts(page)
    open_editor(page, channel, x_id)
    uncertain_existing(page, channel, "503")
    held = []
    state = {"left": 2}

    def handler(route):
        if state["left"] and route.request.method == "GET" and x_id in route.request.url:
            state["left"] -= 1
            response = route.fetch()
            held.append({"route": route, "response": response})
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts**", handler)
    page.get_by_role("button", name="Check saved draft").click()
    deadline = time.time() + 15
    while time.time() < deadline and len(held) < 1:
        page.wait_for_timeout(50)
    page.get_by_role("button", name="Check saved draft").click()
    while time.time() < deadline and len(held) < 2:
        page.wait_for_timeout(50)
    note(f"{label} held={len(held)}")
    if len(held) < 2:
        fail(f"{label} did not hold two checks")
    else:
        fill_editor(page, channel, "Overlap newer")
        held[0]["route"].fulfill(response=held[0]["response"])
        page.wait_for_timeout(400)
        early = page.locator("body").inner_text()
        held[1]["route"].fulfill(response=held[1]["response"])
        page.wait_for_timeout(900)
        body = page.locator("body").inner_text()
        note(f"{label} early_saved={'Saved to My drafts' in early} text={editor_text(page, channel)!r} earlier={'Your earlier version is saved' in body} posts={posts} sql={full_row(x_id)}")
        if "Saved to My drafts" in early or editor_text(page, channel) != "Overlap newer" or "Your earlier version is saved" not in body or len(posts) != 1 or not x_unchanged(full_row(x_id), channel):
            fail(f"{label} applied an older check or wrote")
    context.close()


def case_first_save(browser, token, channel, width):
    label = f"K13 first {channel} {width}"
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts = watch_posts(page)
    open_page(page, f"/login/dashboard/content-optimizer/{channel}")
    if channel == "posts":
        page.get_by_placeholder("ex: AI side hustles, fitness for beginners...").fill("first save check")
        page.get_by_role("button", name="Generate hooks, caption & body").click()
        page.locator("textarea").first.wait_for(timeout=10000)
    elif page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(300)
    marker = "First " + label.replace(" ", "-")
    fill_editor(page, channel, marker)
    gate = install_session_gate(page, "503")
    arm_after_post(page, gate)
    click_save(page)
    page.get_by_role("button", name="Check saved draft").wait_for(timeout=10000)
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1200)
    rows = psql(f"select id || '|' || client_draft_key || '|' || version from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='{marker}'")
    note(f"{label} rows={rows} posts={posts} saved={'Saved to My drafts' in page.locator('body').inner_text()}")
    if len([line for line in rows.splitlines() if line]) != 1 or not rows.endswith("|1"):
        fail(f"{label} first check did not keep one version 1 row rows={rows}")
    else:
        remember_draft(rows.split("|")[0], USER_A)
    fill_editor(page, channel, marker + " more")
    click_save(page)
    page.wait_for_timeout(1400)
    rows_after = psql(f"select id || '|' || version || '|' || hook from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and client_draft_key='{rows.split('|')[1]}'")
    note(f"{label} after={rows_after}")
    if "|2|" not in rows_after or rows_after.count("|") < 2:
        fail(f"{label} second save created another row or skipped version 2 rows={rows_after}")
    context.close()


def case_owner(browser, token_b):
    x_id, y_id, x_key, y_key, y_title = insert_pair("posts", "owner-boundary")
    status, body = api(f"/api/dashboard/content-drafts?id={x_id}", token_b)
    visible = any(item.get("id") == x_id for item in (body.get("drafts") or []))
    note(f"K13 owner status={status} visible={visible} x={full_row(x_id)}")
    x_row = full_row(x_id)
    y_row = full_row(y_id)
    if visible or "|X first|1|" not in x_row or y_row.split("|")[4] != "1":
        fail(f"K13 owner boundary changed or exposed a draft x={x_row} y={y_row}")


def kontroll13_cases(browser, token, token_b):
    for channel in ("posts", "reels"):
        for width in (390, 1440):
            case_switch(browser, token, channel, width, "503", "continue", "after")
            case_switch(browser, token, channel, width, "abort", "continue", "after")
            case_reopen_same_tab(browser, token, channel, width)
        case_switch(browser, token, channel, 1440, "503", "new", "after")
        case_switch(browser, token, channel, 390, "abort", "new", "after")
        case_switch(browser, token, channel, 1440, "503", "copy", "after")
        case_switch(browser, token, channel, 390, "abort", "copy", "after")
        case_switch(browser, token, channel, 1440, "503", "continue", "before")
        case_switch(browser, token, channel, 390, "abort", "continue", "before")
        case_switch(browser, token, channel, 1440, "503", "continue", "during")
        case_switch(browser, token, channel, 390, "abort", "continue", "during")
        case_switch(browser, token, channel, 1440, "503", "new", "before")
        case_switch(browser, token, channel, 390, "abort", "copy", "during")
        case_visible_change(browser, token, channel, 1440, "text", "before", "check")
        case_visible_change(browser, token, channel, 390, "text", "before", "save")
        case_visible_change(browser, token, channel, 1440, "text", "during", "check")
        case_failed_then_newer(browser, token, channel, 1440 if channel == "posts" else 390)
        case_overlap(browser, token, channel, 1440 if channel == "posts" else 390)
        case_first_save(browser, token, channel, 1440 if channel == "posts" else 390)
    case_visible_change(browser, token, "posts", 1440, "product", "before", "check")
    case_visible_change(browser, token, "posts", 390, "product", "during", "check")
    case_owner(browser, token_b)


def k14_row(draft_id):
    return psql(
        "select id || '|' || client_draft_key || '|' || channel || '|' || hook || '|' || version || '|' || coalesce(offer_id::text,'') || '|' || body from user_content_drafts where id='"
        + draft_id
        + "'"
    )


def k14_store(page, channel):
    return page.evaluate(
        """(channel) => {
          const prefix = 'autoaffi_unsaved_work_11111111-1111-4111-8111-111111111111_' + channel;
          const out = {};
          for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key && key.startsWith(prefix)) out[key] = sessionStorage.getItem(key);
          }
          return out;
        }""",
        channel,
    )


def k14_insert(channel, label):
    draft_key = key(label)
    draft_id = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values ('{USER_A}', '{draft_key}', '{channel}', 'X first', '', 'X first', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      returning id;
    """)
    remember_draft(draft_id, USER_A)
    return draft_id, draft_key


def k14_watch(page):
    posts = []
    gets = []

    def on_response(response):
        if response.request.method == "POST" and response.url.rstrip("/").endswith("/api/dashboard/content-drafts"):
            posts.append({"status": response.status, "body": response.request.post_data or ""})

    def on_request(request):
        if request.method == "GET" and "/api/dashboard/content-drafts" in request.url:
            gets.append(request.url)

    page.on("response", on_response)
    page.on("request", on_request)
    return posts, gets


def k14_hold_gets(page):
    held = {"items": [], "armed": False}

    def handler(route):
        if held["armed"] and route.request.method == "GET":
            response = route.fetch()
            version = None
            try:
                payload = json.loads(response.text())
                draft = (payload.get("drafts") or [None])[0]
                version = None if not draft else draft.get("version")
            except Exception:
                version = None
            held["items"].append({"route": route, "response": response, "version": version, "status": response.status, "url": route.request.url})
            return
        route.continue_()

    page.route("**/api/dashboard/content-drafts**", handler)
    return held


def k14_release(held, index):
    item = held["items"][index]
    item["route"].fulfill(response=item["response"])


def case_reload_order(browser, token, channel, width, order, delay_session=False):
    label = f"K14 {channel} {width} {order}{' delay-session' if delay_session else ''}"
    draft_id, draft_key = k14_insert(channel, f"{channel}-{width}-{order}-{'delay' if delay_session else 'order'}")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts, gets = k14_watch(page)
    open_editor(page, channel, draft_id)
    uncertain_existing(page, channel, "503")
    held = k14_hold_gets(page)
    held["armed"] = True
    session = {"armed": False, "held": None}

    def hold_session(route):
        if session["armed"] and route.request.method == "GET" and session["held"] is None:
            session["held"] = {"route": route, "response": route.fetch()}
            return
        route.continue_()

    if delay_session:
        page.route("**/api/auth/session", hold_session)
    page.get_by_role("button", name="Check saved draft").click()
    deadline = time.time() + 20
    while time.time() < deadline and len(held["items"]) < 1:
        page.wait_for_timeout(50)
    if len(held["items"]) < 1:
        fail(f"{label} check was not held")
        context.close()
        return
    note(f"{label} held-check version={held['items'][0]['version']} status={held['items'][0]['status']} sql={k14_row(draft_id)}")
    status, payload = api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Newer remote", "caption": "", "body": "Newer remote" if channel == "reels" else "X first",
        "offerId": OFFER_9, "expectedVersion": 2,
    })
    note(f"{label} remote status={status} sql={k14_row(draft_id)}")
    if status != 200 or "|Newer remote|3|" not in k14_row(draft_id) or OFFER_9 not in k14_row(draft_id):
        fail(f"{label} remote write failed sql={k14_row(draft_id)}")
    page.get_by_role("button", name="Reload saved draft").click()
    deadline = time.time() + 20
    while time.time() < deadline and len(held["items"]) < 2:
        page.wait_for_timeout(50)
    if len(held["items"]) < 2:
        fail(f"{label} reload was not held")
        context.close()
        return
    note(f"{label} held-reload version={held['items'][1]['version']} status={held['items'][1]['status']}")
    if delay_session:
        k14_release(held, 1)
        page.wait_for_timeout(500)
        session["armed"] = True
        k14_release(held, 0)
        wait_deadline = time.time() + 10
        while time.time() < wait_deadline and session["held"] is None:
            page.wait_for_timeout(50)
        note(f"{label} reload-shown text={editor_text(page, channel)!r} session_held={session['held'] is not None}")
        if session["held"]:
            session["held"]["route"].fulfill(response=session["held"]["response"])
        page.wait_for_timeout(900)
    else:
        first, second = (0, 1) if order == "check-first" else (1, 0)
        k14_release(held, first)
        page.wait_for_timeout(900)
        note(f"{label} after-first text={editor_text(page, channel)!r} saved={'Saved to My drafts' in page.locator('body').inner_text()}")
        k14_release(held, second)
        page.wait_for_timeout(900)
    held["armed"] = False
    text = editor_text(page, channel)
    body = page.locator("body").inner_text()
    note(f"{label} after-both text={text!r} saved={'Saved to My drafts' in body} reopened={'The saved draft is open again.' in body} store={k14_store(page, channel)} sql={k14_row(draft_id)}")
    if text != "Newer remote":
        fail(f"{label} did not show version 3 text={text!r}")
    if "Saved to My drafts" in body:
        fail(f"{label} kept the older save confirmation")
    fill_editor(page, channel, "Text after load")
    before = len(posts)
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1400)
    saved = k14_row(draft_id)
    note(f"{label} next posts={posts[before:]} sql={saved} store={k14_store(page, channel)}")
    if not posts[before:] or posts[before:][0]["status"] != 200 or '"expectedVersion":3' not in posts[before:][0]["body"] or OFFER_9 not in posts[before:][0]["body"]:
        fail(f"{label} next save did not use version 3 and product 9 posts={posts[before:]}")
    if "|Text after load|4|" not in saved or OFFER_9 not in saved:
        fail(f"{label} sql did not become version 4 sql={saved}")
    context.close()


def case_direct_reload(browser, token, channel, width):
    label = f"K14 direct {channel} {width}"
    draft_id, draft_key = k14_insert(channel, f"{channel}-{width}-direct")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts, gets = k14_watch(page)
    open_editor(page, channel, draft_id)
    uncertain_existing(page, channel, "503")
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(1400)
    store = k14_store(page, channel)
    note(f"{label} reloaded text={editor_text(page, channel)!r} message={'The saved draft is open again.' in page.locator('body').inner_text()} store={store} sql={k14_row(draft_id)}")
    if any('"version":1' in (value or "") for value in store.values()):
        fail(f"{label} left a version 1 local record store={store}")
    open_editor(page, channel, draft_id)
    page.wait_for_timeout(800)
    conflict = page.get_by_role("button", name="Reload saved draft").count()
    disabled = page.get_by_role("button", name="Save changes").is_disabled()
    note(f"{label} same-tab text={editor_text(page, channel)!r} conflict={conflict} disabled={disabled} store={k14_store(page, channel)}")
    if conflict or disabled or editor_text(page, channel) != "Edited":
        fail(f"{label} showed a false conflict")
    fill_editor(page, channel, "Text after load")
    before = len(posts)
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1400)
    saved = k14_row(draft_id)
    note(f"{label} next posts={posts[before:]} sql={saved}")
    if not posts[before:] or '"expectedVersion":2' not in posts[before:][0]["body"] or "|Text after load|3|" not in saved:
        fail(f"{label} next save did not use version 2 sql={saved} posts={posts[before:]}")
    context.close()


def case_reload_keeps_newer(browser, token, channel, width):
    label = f"K14 newer-local {channel} {width}"
    draft_id, draft_key = k14_insert(channel, f"{channel}-{width}-newer-local")
    other_id, other_key = k14_insert(channel, f"{channel}-{width}-other-local")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    open_editor(page, channel, draft_id)
    uncertain_existing(page, channel, "503")
    held = k14_hold_gets(page)
    held["armed"] = True
    page.get_by_role("button", name="Reload saved draft").click()
    deadline = time.time() + 20
    while time.time() < deadline and len(held["items"]) < 1:
        page.wait_for_timeout(50)
    if len(held["items"]) < 1:
        fail(f"{label} reload was not held")
        context.close()
        return
    fill_editor(page, channel, "Changed after click")
    page.evaluate(
        """([key, value]) => sessionStorage.setItem(key, value)""",
        [
            f"autoaffi_unsaved_work_{USER_A}_{channel}_{other_id}",
            json.dumps({
                "userId": USER_A, "channel": channel, "hook": "Other local", "caption": "", "body": "Other local",
                "offerId": OFFER_8, "clientDraftKey": other_key, "draftId": other_id, "version": 1, "legacyUnknown": False,
            }),
        ],
    )
    k14_release(held, 0)
    page.wait_for_timeout(900)
    held["armed"] = False
    text = editor_text(page, channel)
    other_store = page.evaluate("(key) => sessionStorage.getItem(key)", f"autoaffi_unsaved_work_{USER_A}_{channel}_{other_id}")
    note(f"{label} text={text!r} other={other_store} sql={k14_row(draft_id)} store={k14_store(page, channel)}")
    if text != "Changed after click":
        fail(f"{label} reload overwrote newer local text text={text!r}")
    if not other_store or "Other local" not in other_store:
        fail(f"{label} cleared another local draft")
    if "|Edited|2|" not in k14_row(draft_id):
        fail(f"{label} changed SQL sql={k14_row(draft_id)}")
    context.close()


def case_failed_reload(browser, token, channel, width):
    label = f"K14 failed-reload {channel} {width}"
    draft_id, draft_key = k14_insert(channel, f"{channel}-{width}-failed-reload")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    open_editor(page, channel, draft_id)
    uncertain_existing(page, channel, "abort")
    page.route("**/api/dashboard/content-drafts**", lambda route: route.abort() if route.request.method == "GET" else route.continue_())
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(1000)
    body = page.locator("body").inner_text()
    note(f"{label} failed text={editor_text(page, channel)!r} check={page.get_by_role('button', name='Check saved draft').count()} body_has_read={'could not be read' in body} sql={k14_row(draft_id)}")
    if editor_text(page, channel) != "Edited" or page.get_by_role("button", name="Check saved draft").count() < 1:
        fail(f"{label} failed reload did not keep the draft and a check")
    page.unroute("**/api/dashboard/content-drafts**")
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1200)
    note(f"{label} recheck text={editor_text(page, channel)!r} saved={'Saved to My drafts' in page.locator('body').inner_text()} sql={k14_row(draft_id)}")
    if "Saved to My drafts" not in page.locator("body").inner_text() or "|Edited|2|" not in k14_row(draft_id):
        fail(f"{label} later check did not confirm the saved draft")
    context.close()


def case_first_reload(browser, token, channel, width):
    label = f"K14 first {channel} {width}"
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts, gets = k14_watch(page)
    open_page(page, f"/login/dashboard/content-optimizer/{channel}")
    if channel == "reels" and page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(300)
    if page.get_by_role("button", name="New draft").count():
        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="New draft").click()
        page.wait_for_timeout(500)
    if channel == "posts" and page.locator("textarea").count() == 0:
        page.get_by_placeholder("ex: AI side hustles, fitness for beginners...").fill("First ever")
        page.get_by_role("button", name="Generate hooks, caption & body").click()
        page.locator("textarea").first.wait_for(timeout=15000)
    fill_editor(page, channel, "First ever")
    gate = install_session_gate(page, "503")
    arm_after_post(page, gate)
    save_name = "Save for later" if page.get_by_role("button", name="Save for later").count() else "Save changes"
    page.get_by_role("button", name=save_name).click()
    page.get_by_role("button", name="Check saved draft").wait_for(timeout=15000)
    created = json.loads(posts[-1]["body"])
    draft_key = created["clientDraftKey"]
    draft_id = psql(f"select id from user_content_drafts where user_id='{USER_A}' and client_draft_key='{draft_key}'")
    remember_draft(draft_id, USER_A)
    note(f"{label} saved key={draft_key} sql={k14_row(draft_id)} hits={gate['hits']}")
    status, payload = api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Other tab", "caption": "", "body": "Other tab", "offerId": None, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1200)
    before_gets = len(gets)
    before_posts = len(posts)
    page.get_by_role("button", name="Reload saved draft").click()
    page.wait_for_timeout(1400)
    text = editor_text(page, channel)
    note(f"{label} reload gets={gets[before_gets:]} posts={posts[before_posts:]} text={text!r} sql={k14_row(draft_id)} store={k14_store(page, channel)}")
    if text != "Other tab" or not any(draft_id in url for url in gets[before_gets:]):
        fail(f"{label} reload did not show version 2 text={text!r} gets={gets[before_gets:]}")
    if posts[before_posts:]:
        fail(f"{label} reload wrote posts={posts[before_posts:]}")
    rows = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and client_draft_key='{draft_key}'")
    if rows != "1" or "|Other tab|2|" not in k14_row(draft_id):
        fail(f"{label} duplicate or wrong version rows={rows} sql={k14_row(draft_id)}")
    fill_editor(page, channel, "After first reload")
    before = len(posts)
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1400)
    note(f"{label} next posts={posts[before:]} sql={k14_row(draft_id)}")
    if not posts[before:] or '"expectedVersion":2' not in posts[before:][0]["body"] or "|After first reload|3|" not in k14_row(draft_id):
        fail(f"{label} next save failed sql={k14_row(draft_id)} posts={posts[before:]}")
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Server again", "caption": "", "body": "Server again", "offerId": None, "expectedVersion": 3,
    })
    before = len(posts)
    fill_editor(page, channel, "Local again")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1200)
    note(f"{label} conflict posts={posts[before:]} conflict={page.get_by_role('button', name='Reload saved draft').count()} sql={k14_row(draft_id)} text={editor_text(page, channel)!r}")
    if "|Server again|4|" not in k14_row(draft_id) or page.get_by_role("button", name="Reload saved draft").count() < 1:
        fail(f"{label} later server change was not protected sql={k14_row(draft_id)}")
    context.close()

    # separate copy keeps the customer's own text
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    posts, gets = k14_watch(page)
    open_page(page, f"/login/dashboard/content-optimizer/{channel}")
    if channel == "reels" and page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(300)
    if channel == "posts" and page.locator("textarea").count() == 0:
        page.get_by_placeholder("ex: AI side hustles, fitness for beginners...").fill("First ever")
        page.get_by_role("button", name="Generate hooks, caption & body").click()
        page.locator("textarea").first.wait_for(timeout=15000)
    fill_editor(page, channel, "First ever")
    gate = install_session_gate(page, "503")
    arm_after_post(page, gate)
    save_name = "Save for later" if page.get_by_role("button", name="Save for later").count() else "Save changes"
    page.get_by_role("button", name=save_name).click()
    page.get_by_role("button", name="Check saved draft").wait_for(timeout=15000)
    created = json.loads(posts[-1]["body"])
    draft_key = created["clientDraftKey"]
    draft_id = psql(f"select id from user_content_drafts where user_id='{USER_A}' and client_draft_key='{draft_key}'")
    remember_draft(draft_id, USER_A)
    api("/api/dashboard/content-drafts", token, "POST", {
        "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
        "hook": "Other tab", "caption": "", "body": "Other tab", "offerId": None, "expectedVersion": 1,
    })
    page.get_by_role("button", name="Check saved draft").click()
    page.wait_for_timeout(1000)
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1500)
    copy = psql(f"select id || '|' || client_draft_key || '|' || hook || '|' || version from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and client_draft_key <> '{draft_key}' and hook='First ever' order by created_at desc limit 1")
    note(f"{label} copy={copy} original={k14_row(draft_id)} text={editor_text(page, channel)!r}")
    if not copy:
        fail(f"{label} separate copy was not saved")
    else:
        remember_draft(copy.split("|")[0], USER_A)
    if "|Other tab|2|" not in k14_row(draft_id):
        fail(f"{label} copy changed the original sql={k14_row(draft_id)}")
    context.close()


def kontroll14_cases(browser, token):
    for channel in ("posts", "reels"):
        for width in (390, 1440):
            case_reload_order(browser, token, channel, width, "check-first")
            case_reload_order(browser, token, channel, width, "reload-first")
            case_direct_reload(browser, token, channel, width)
        case_reload_order(browser, token, channel, 390 if channel == "reels" else 1440, "reload-first", delay_session=True)
        case_reload_keeps_newer(browser, token, channel, 1440 if channel == "posts" else 390)
        case_failed_reload(browser, token, channel, 1440 if channel == "posts" else 390)
        case_first_reload(browser, token, channel, 1440 if channel == "posts" else 390)


def prove_ext7_collision():
    before = offer_columns()
    planted = psql(f"""
      insert into user_offers (user_id, source, external_id, title, is_primary, affiliate_link)
      values ('{USER_A}', 'warriorplus', 'ext7', 'Earlier user offer 7', false, '/go/offer/earlier-7')
      returning id;
    """)
    planted_before = psql(f"select to_jsonb(user_offers)::text from user_offers where id='{planted}'")
    env = os.environ.copy()
    env["AUTOAFFI_BEHAVIOR_BASE"] = BASE
    env["AUTOAFFI_SQL_SOCK"] = SOCK
    env["AUTOAFFI_SQL_PORT"] = PORT
    env["AUTOAFFI_COLLISION_ONLY"] = "1"
    result = subprocess.run([sys.executable, os.path.abspath(__file__)], env=env, capture_output=True, text=True)
    planted_after = psql(f"select to_jsonb(user_offers)::text from user_offers where id='{planted}'")
    note(f"K12 ext7 collision status={result.returncode} same={planted_before == planted_after} out={result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ''}")
    if result.returncode != 2 or "existing warriorplus ext7" not in result.stdout or planted_before != planted_after:
        fail("an older warriorplus ext7 offer was not left untouched")
    psql(f"delete from user_offers where id='{planted}'")
    after = offer_columns()
    if before != after:
        fail("the ext7 collision check changed another offer row")


def main():
    if os.environ.get("AUTOAFFI_ENV_CHECK_ONLY") == "1":
        confirm_same_database("unused")
        return 0
    if os.environ.get("AUTOAFFI_COLLISION_ONLY") != "1":
        prove_wrong_environment_aborts()
    token_a = mint(USER_A, "a@example.test")
    token_b = mint(USER_B, "b@example.test")
    confirm_same_database(token_a)
    if existing_ext7():
        abort("existing warriorplus ext7 offer must stay untouched")
    if os.environ.get("AUTOAFFI_COLLISION_ONLY") != "1" and os.environ.get("AUTOAFFI_K13_ONLY") != "1":
        plant_older_rows()
        prove_collision_aborts()
        prove_ext7_collision()
    older = psql("select coalesce(string_agg(id || '|' || user_id || '|' || client_draft_key || '|' || hook || '|' || version || '|' || coalesce(offer_id::text,''), ',' order by id), '') from user_content_drafts")
    older_offers = offer_columns()
    note("OLDER before drafts=" + older + " offers=" + older_offers)
    existing_offer = psql(f"select id from user_offers where id in ('{OFFER_8}', '{OFFER_9}', '{OFFER_4}') limit 1")
    if existing_offer:
        abort("reserved offer id already exists")
    ids = seed()
    unrelated_draft = psql(f"""
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_state, version)
      values ('{USER_B}', '{RUN}-unrelated-b', 'posts', 'Unrelated B', '', 'Unrelated B', 'none', 1)
      returning id;
    """)
    unrelated_offer = psql(f"""
      insert into user_offers (id, user_id, source, title, is_primary, affiliate_link)
      values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '{USER_A}', 'byo', 'Unrelated A offer', false, '/go/offer/unrelated-a')
      returning id;
    """)
    note("UNRELATED planted draft=" + unrelated_draft + " offer=" + unrelated_offer)
    status, body = api("/api/products/search?q=camera&limit=5", token_a)
    note("SEARCH " + str(status))
    if status != 200:
        fail("real local product search failed")
    preexisting = psql("select id from user_offers")
    PREEXISTING_OFFERS.update(item for item in preexisting.splitlines() if item)
    if existing_ext7():
        abort("existing warriorplus ext7 offer must stay untouched")
    status, body = api("/api/offers/select", token_a, "POST", {
        "editorUserId": USER_A, "from": "posts", "promotionPlatform": "instagram",
        "item": {"source": "warriorplus", "external_id": "ext7", "title": "Camera Pro 7", "product_url": "https://example.test/camera-7"},
    })
    saved = body.get("saved") or {}
    note(f"API warriorplus status={status} source={saved.get('source')} external={saved.get('external_id')} id={saved.get('id')}")
    global PRODUCT_7
    PRODUCT_7 = saved.get("id") or ""
    remember_offer(PRODUCT_7, USER_A)
    if status != 200 or saved.get("source") != "warriorplus" or saved.get("external_id") != "ext7" or not PRODUCT_7:
        fail("warriorplus index lookup changed")
    grant_cases(token_a)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)
        if os.environ.get("AUTOAFFI_K14_ONLY") == "1":
            kontroll14_cases(browser, token_a)
        elif os.environ.get("AUTOAFFI_K13_ONLY") == "1":
            kontroll13_cases(browser, token_a, token_b)
        else:
            section1_continue(browser, token_a, ids, "post-8", RUN + " Post eight", OFFER_8, 1440)
            section1_continue(browser, token_a, ids, "post-none", RUN + " Post none", "", 1440)
            delayed_continue(browser, token_a, ids)
            reload_after_conflict(browser, token_a, ids, OFFER_9, "to-9", 1440)
            reload_after_conflict(browser, token_a, ids, OFFER_8, "to-8", 1440)
            reload_after_conflict(browser, token_a, ids, None, "to-none", 1440)
            reload_after_conflict(browser, token_a, ids, OFFER_9, "to-9-390", 390)
            reload_after_conflict(browser, token_a, ids, OFFER_9, "delayed", 1440, delayed=True)
            reload_after_conflict(browser, token_a, ids, OFFER_9, "read-fail", 1440, fail_read=True)
            reload_after_conflict(browser, token_a, ids, OFFER_8, "explicit", 1440, explicit=True)
            delayed_reload_text(browser, token_a, "posts", ids["post-first"], key("post-first"), 1440, "session", "text")
            delayed_reload_text(browser, token_a, "posts", ids["post-first"], key("post-first"), 390, "session", "text")
            delayed_reload_text(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), 1440, "session", "text")
            delayed_reload_text(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), 390, "session", "text")
            delayed_reload_text(browser, token_a, "posts", ids["post-first"], key("post-first"), 1440, "draft", "text")
            delayed_reload_text(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), 390, "draft", "text")
            delayed_reload_text(browser, token_a, "posts", ids["post-first"], key("post-first"), 1440, "session", "none")
            delayed_reload_text(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), 390, "session", "none")
            delayed_session_switch(browser, token_a, ids)
            link_after_failed_or_late_reload(browser, token_a, ids, "503")
            link_after_failed_or_late_reload(browser, token_a, ids, "hold")
            link_after_failed_or_late_reload(browser, token_a, ids, "abort")
            link_after_failed_or_late_reload(browser, token_a, ids, "503", OFFER_9)
            link_after_failed_or_late_reload(browser, token_a, ids, "503", None)
            link_after_failed_or_late_reload(browser, token_a, ids, "hold", OFFER_9)
            link_after_failed_or_late_reload(browser, token_a, ids, "hold", None)
            copy_after_failed_reload(browser, token_a, ids)
            section2_preserve(browser, token_a, "posts", ids["copy-post"], key("copy-post"), "Copy post")
            section2_preserve(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), "Copy reel")
            save_other_then_resume(browser, token_a, "posts", ids["copy-post"], key("copy-post"), "Copy post", ids["other-post"], "Other post")
            save_other_then_resume(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), "Copy reel", ids["other-reel"], "Other reel")
            two_unclear_attempts(browser, token_a, "posts", ids["copy-post"], key("copy-post"), "Copy post", ids["copy-post-b"], key("copy-post-b"), "Copy post B")
            two_unclear_attempts(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), "Copy reel", ids["copy-reel-b"], key("copy-reel-b"), "Copy reel B")
            explicit_new_copy(browser, token_a, "posts", ids["copy-post"], key("copy-post"), "Copy post", 1440)
            explicit_new_copy(browser, token_a, "reels", ids["copy-reel"], key("copy-reel"), "Copy reel", 390)
            account_switch(browser, token_a, token_b, ids)
            for channel in ("posts", "reels"):
                for width in (390, 1440):
                    late_account_response(browser, token_a, token_b, channel, width, "draft")
                    late_account_response(browser, token_a, token_b, channel, width, "session")
                    late_account_response(browser, token_a, token_b, channel, width, "draft", release_before_switch=True)
                    late_account_response(browser, token_a, token_b, channel, width, "draft", choose_b=True)
                    late_account_response(browser, token_a, token_b, channel, width, "session", choose_b=True)
            two_concurrent_reloads(browser, token_a, "posts", 1440)
            two_concurrent_reloads(browser, token_a, "reels", 390)
            replace_during_held_reload(browser, token_a, "posts", 1440)
            replace_during_held_reload(browser, token_a, "posts", 390)
            replace_during_held_reload(browser, token_a, "reels", 1440)
            replace_during_held_reload(browser, token_a, "reels", 390)
            replace_during_held_reload(browser, token_a, "posts", 1440, "seven")
            replace_during_held_reload(browser, token_a, "posts", 1440, hold_at="session")
            link_after_failed_reload_replace(browser, token_a, "503", "keep")
            link_after_failed_reload_replace(browser, token_a, "abort", "keep")
            link_after_failed_reload_replace(browser, token_a, "hold", "keep")
            link_after_failed_reload_replace(browser, token_a, "503", "vault")
            link_after_failed_reload_replace(browser, token_a, "abort", "search")
            link_after_failed_reload_replace(browser, token_a, "hold", "vault")
            link_after_failed_reload_replace(browser, token_a, "503", "none")
            link_after_failed_reload_replace(browser, token_a, "hold", "search")
            for channel in ("posts", "reels"):
                for width in (390, 1440):
                    confirmed_replace_during_held_read(browser, token_a, channel, width, "eight", "read-first")
                    confirmed_replace_during_held_read(browser, token_a, channel, width, "eight", "replace-first")
                    post_save_session_failure(browser, token_a, channel, width, "abort")
                    post_save_session_failure(browser, token_a, channel, width, "503")
            confirmed_replace_during_held_read(browser, token_a, "posts", 1440, "four", "read-first")
            confirmed_replace_during_held_read(browser, token_a, "posts", 390, "four", "read-first")
            confirmed_replace_during_held_read(browser, token_a, "posts", 1440, "none", "read-first")
            confirmed_replace_during_held_read(browser, token_a, "posts", 1440, "eight", "cancel")
            confirmed_replace_during_held_read(browser, token_a, "reels", 1440, "eight", "cancel")
            confirmed_replace_during_held_read(browser, token_a, "posts", 1440, "eight", "fail")
            confirmed_replace_during_held_read(browser, token_a, "reels", 1440, "eight", "fail")
            kontroll13_cases(browser, token_a, token_b)
            kontroll14_cases(browser, token_a)
        browser.close()
    if CREATED_DRAFTS:
        psql("delete from user_content_drafts where id in ('" + "','".join(CREATED_DRAFTS) + "')")
    if CREATED_OFFERS:
        psql("delete from user_offers where id in ('" + "','".join(sorted(set(CREATED_OFFERS))) + "')")
    older_ids = [item.split("|")[0] for item in older.split(",") if item]
    older_filter = "'" + "','".join(older_ids) + "'" if older_ids else "''"
    older_after = psql("select coalesce(string_agg(id || '|' || user_id || '|' || client_draft_key || '|' || hook || '|' || version || '|' || coalesce(offer_id::text,''), ',' order by id), '') from user_content_drafts where id in (" + older_filter + ")")
    older_offers_after = psql(
        "select coalesce(string_agg(to_jsonb(user_offers)::text, E'\\n' order by id), '') from user_offers where id <> '"
        + unrelated_offer
        + "'"
    )
    note("OLDER after drafts=" + older_after + " offers=" + older_offers_after)
    if older_after != older or older_offers_after != older_offers:
        fail("cleanup changed an older row or offer")
    unrelated_after = psql(f"select hook || '|' || version from user_content_drafts where id='{unrelated_draft}'")
    unrelated_offer_after = psql(f"select title from user_offers where id='{unrelated_offer}'")
    note("UNRELATED after draft=" + unrelated_after + " offer=" + unrelated_offer_after)
    if unrelated_after != "Unrelated B|1" or unrelated_offer_after != "Unrelated A offer":
        fail("cleanup removed an unrelated row that appeared during the run")
    psql(f"delete from user_content_drafts where id='{unrelated_draft}'")
    psql(f"delete from user_offers where id='{unrelated_offer}'")
    note(f"FAILURES {len(FAILURES)}")
    for item in FAILURES:
        note(" - " + item)
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
