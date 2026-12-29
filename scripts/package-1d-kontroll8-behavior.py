#!/usr/bin/env python3
"""Kontroll 8 behavior checks. App and SQL must share one local disposable database."""
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = os.environ.get("AUTOAFFI_BEHAVIOR_BASE", "http://127.0.0.1:3026")
WORKDIR = os.environ.get("AUTOAFFI_BEHAVIOR_WORKDIR", "/tmp/autoaffi-1d-kontroll8-work")
SOCK = os.environ.get("AUTOAFFI_SQL_SOCK", "/tmp/autoaffi-1d-kontroll8-sock")
PORT = os.environ.get("AUTOAFFI_SQL_PORT", "55464")
USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"
OUTSIDE = "99999999-9999-4999-8999-999999999999"
OFFER_8 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OFFER_9 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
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
    return subprocess.check_output([
        "/usr/lib/postgresql/17/bin/psql", "-h", SOCK, "-p", PORT,
        "-U", "autoaffi", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql,
    ], text=True).strip()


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
    return psql(
        "select hook || '|' || version || '|' || coalesce(offer_id::text,'') || '|' || coalesce(offer_link,'') || '|' || coalesce(offer_state,'') || '|' || client_draft_key from user_content_drafts where id='"
        + draft_id + "'"
    )


def confirm_same_database(token):
    parsed = urlparse(BASE)
    if parsed.hostname not in ("127.0.0.1", "localhost") or parsed.scheme != "http":
        abort("app address is not a local loopback server")
    if not SOCK.startswith("/tmp/autoaffi-1d-kontroll8-sock"):
        abort("SQL socket is not the Kontroll 8 disposable socket")
    marker = psql("select id from kontroll8_env_marker where id='kontroll8-disposable'")
    if marker != "kontroll8-disposable":
        abort("disposable marker missing")
    probe = "k8-probe-" + os.urandom(4).hex()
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


def seed():
    psql(f"""
      insert into auth.users (id) values ('{USER_A}'), ('{USER_B}'), ('{OUTSIDE}') on conflict do nothing;
      insert into user_offers (id, user_id, source, title, is_primary, affiliate_link)
      values
        ('{OFFER_8}', '{USER_A}', 'byo', 'Offer 8', true, '/go/offer/{OFFER_8}'),
        ('{OFFER_9}', '{USER_A}', 'byo', 'Offer 9', false, '/go/offer/{OFFER_9}')
      on conflict (id) do update set title=excluded.title, user_id=excluded.user_id, affiliate_link=excluded.affiliate_link;
      delete from user_content_drafts where user_id in ('{USER_A}', '{USER_B}') and client_draft_key like 'k8-%';
      delete from user_content_drafts where user_id='{USER_A}' and hook in ('Local1', 'Next local', 'Later text', 'Other tab edit', 'First draft seven');
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values
        ('{USER_A}', 'k8-post-first', 'posts', 'Post first', '', 'Post first', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k8-post-8', 'posts', 'Post eight', '', 'Post eight', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k8-post-none', 'posts', 'Post none', '', 'Post none', null, null, 'none', 1),
        ('{USER_A}', 'k8-copy-post', 'posts', 'Copy post', '', 'Copy post', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k8-copy-reel', 'reels', 'Copy reel', '', 'Copy reel', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{OUTSIDE}', 'k8-outside', 'posts', 'Outside control', '', 'Outside control', null, null, 'none', 1)
      on conflict (user_id, client_draft_key) do update set hook=excluded.hook, body=excluded.body, offer_id=excluded.offer_id, offer_link=excluded.offer_link, offer_state=excluded.offer_state, version=1;
    """)
    return {key: psql(f"select id from user_content_drafts where client_draft_key='{key}' and user_id='{USER_A}'") for key in [
        "k8-post-first", "k8-post-8", "k8-post-none", "k8-copy-post", "k8-copy-reel"
    ]}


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


def copied(page):
    return page.evaluate("window.__copied || ''")


def copy_both(page):
    link = ""
    if page.get_by_role("button", name="Copy affiliate link").count():
        page.get_by_role("button", name="Copy affiliate link").click()
        page.wait_for_timeout(200)
        link = copied(page)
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
    elif link or "Link:" in whole:
        fail(f"{label} copied a link when the draft has none link={link} whole={whole}")


def section1(browser, token, ids, second_key, second_label, expect_offer, width):
    if second_key == "k8-post-8":
        psql(f"update user_content_drafts set hook='Post eight', body='Post eight', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids[second_key]}'")
    else:
        psql(f"update user_content_drafts set hook='Post none', body='Post none', offer_id=null, offer_link=null, offer_state='none', version=1 where id='{ids[second_key]}'")
    psql(f"update user_content_drafts set hook='Post first', body='Post first', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['k8-post-first']}'")
    context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
    prepare(context, token)
    page = context.new_page()
    selects = []
    page.on("request", lambda req: selects.append(req.post_data or "") if req.method == "POST" and "/api/offers/select" in req.url else None)
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k8-post-first']}")
    page.locator("textarea").nth(0).fill("First draft seven")
    posts_search(page)
    choose_camera(page, "Camera Pro 7")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1000)
    first_offer = psql(f"select coalesce(offer_id::text,'') from user_content_drafts where id='{ids['k8-post-first']}'")
    continue_draft(page, second_label)
    before = len(selects)
    link, whole = copy_both(page)
    note(f"S1 {width} {second_key} before link={link} sql={draft_row(ids[second_key])} selects={len(selects)-before}")
    expect_link(f"S1 {second_key} before", link, whole, expect_offer)
    if len(selects) != before:
        fail(f"S1 {second_key} started a select call without a new product click")
    page.locator("textarea").nth(0).fill(second_label + " edited")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1000)
    link2, whole2 = copy_both(page)
    sql = draft_row(ids[second_key])
    note(f"S1 {width} {second_key} after link={link2} sql={sql}")
    expect_link(f"S1 {second_key} after", link2, whole2, expect_offer)
    if expect_offer:
        if expect_offer not in sql or "attached" not in sql:
            fail(f"S1 {second_key} did not keep product 8 after save")
    elif "|none|" not in sql and not sql.endswith("|none|" + second_key) and "||none|" not in sql:
        if "none" not in sql.split("|")[4]:
            fail(f"S1 {second_key} attached a product without a new click sql={sql}")
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids[second_key]}")
    page.wait_for_timeout(800)
    link3, whole3 = copy_both(page)
    note(f"S1 {width} {second_key} reopen link={link3} sql={draft_row(ids[second_key])}")
    expect_link(f"S1 {second_key} reopen", link3, whole3, expect_offer)
    context.close()
    return first_offer


def delayed_and_explicit(browser, token, ids):
    psql(f"update user_content_drafts set hook='Post none', body='Post none', offer_id=null, offer_link=null, offer_state='none', version=1 where id='{ids['k8-post-none']}'")
    psql(f"update user_content_drafts set hook='Post first', body='Post first', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['k8-post-first']}'")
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
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k8-post-first']}")
    posts_search(page)
    holding["on"] = True
    page.locator("button").filter(has_text="Result").filter(has_text="Camera Pro 7").first.click()
    page.wait_for_timeout(400)
    continue_draft(page, "Post none")
    holding["on"] = False
    for route in held:
        route.continue_()
    held.clear()
    page.wait_for_timeout(1200)
    link, whole = copy_both(page)
    sql = draft_row(ids["k8-post-none"])
    note(f"S1 delayed link={link} sql={sql}")
    expect_link("S1 delayed", link, whole, "")
    if "none" not in sql:
        fail("delayed product response changed the draft without a product")
    posts_search(page)
    choose_camera(page, "Camera Pro 7")
    page.locator("textarea").nth(0).fill("Post none chose seven")
    page.get_by_role("button", name="Save changes").click()
    page.wait_for_timeout(1000)
    link2, whole2 = copy_both(page)
    chosen = psql(f"select coalesce(offer_id::text,'') from user_content_drafts where id='{ids['k8-post-none']}'")
    note(f"S1 explicit link={link2} offer={chosen} sql={draft_row(ids['k8-post-none'])}")
    if not chosen or chosen not in link2 or chosen not in whole2:
        fail("explicit product 7 choice on the second draft did not copy that product")
    context.close()


def reset_copy(channel, draft_id):
    psql(f"delete from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook in ('Local1','Next local','Later text','Other tab edit')")
    psql(f"update user_content_drafts set hook='Copy {channel}', body='Copy {channel}', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{draft_id}'")


def open_editor(page, channel, draft_id):
    open_page(page, f"/login/dashboard/content-optimizer/{channel}?draft={draft_id}")
    if channel == "reels" and page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(300)


def lose_copy(browser, token, channel, draft_id, draft_key):
    context = browser.new_context(viewport={"width": 1440, "height": 900})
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
    copy_id = psql(f"select id from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Local1' order by created_at desc limit 1")
    copy_key = psql(f"select client_draft_key from user_content_drafts where id='{copy_id}'") if copy_id else ""
    note(f"S2 {channel} lost copy={draft_row(copy_id) if copy_id else 'none'}")
    if not copy_id:
        fail(f"S2 {channel} did not store the copy before the lost response")
    return context, page, copy_id, copy_key


def section2(browser, token, channel, draft_id, draft_key):
    reset_copy(channel, draft_id)
    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key)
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
    note(f"S2.1 {channel} retry sql={after_retry} conflict={page.get_by_role('button', name='Replace the newer saved version').count()} text={page.locator('textarea').nth(0).input_value()!r}")
    if "Other tab edit|2|" not in after_retry:
        fail(f"S2.1 {channel} retry changed the independently edited copy")
    if page.locator("textarea").nth(0).input_value() != "Local1":
        fail(f"S2.1 {channel} retry dropped the local text")
    if not page.get_by_role("button", name="Replace the newer saved version").count():
        fail(f"S2.1 {channel} did not ask for a new decision")
    page.locator("textarea").nth(0).fill("Next local")
    if page.get_by_role("button", name="Save changes").count() and not page.get_by_role("button", name="Save changes").is_disabled():
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(800)
    after_save = draft_row(copy_id)
    note(f"S2.1 {channel} normal save sql={after_save}")
    if "Other tab edit|2|" not in after_save:
        fail(f"S2.1 {channel} normal save replaced an unseen copy version")
    page.once("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="Replace the newer saved version").click()
    page.wait_for_timeout(1000)
    replaced = draft_row(copy_id)
    note(f"S2.1 {channel} confirmed replace sql={replaced}")
    if "Next local|3|" not in replaced:
        fail(f"S2.1 {channel} confirmed replacement did not use the version the customer saw")
    context.close()

    reset_copy(channel, draft_id)
    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key)
    page.locator("textarea").nth(0).fill("Later text")
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    open_editor(page, channel, copy_id)
    copy_text = page.locator("textarea").nth(0).input_value()
    open_editor(page, channel, draft_id)
    original_text = page.locator("textarea").nth(0).input_value()
    note(f"S2.2 {channel} copy_text={copy_text!r} original_text={original_text!r} copy={draft_row(copy_id)} original={draft_row(draft_id)}")
    if copy_text != "Later text":
        fail(f"S2.2 {channel} later text did not return on the copy")
    if original_text == "Later text":
        fail(f"S2.2 {channel} later text returned under the original")
    if "Local1|1|" not in draft_row(copy_id) or "Server2|2|" not in draft_row(draft_id):
        fail(f"S2.2 {channel} changed a stored row while keeping later text local")
    context.close()

    reset_copy(channel, draft_id)
    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key)
    open_editor(page, channel, draft_id)
    if page.get_by_role("button", name="Save as a separate copy").count():
        page.get_by_role("button", name="Save as a separate copy").click()
        page.wait_for_timeout(1000)
    else:
        fail(f"S2.3 {channel} could not resume the unclear copy after reopen")
    copies = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Local1'")
    note(f"S2.3 {channel} copies={copies} original={draft_row(draft_id)}")
    if copies != "1" or "Server2|2|" not in draft_row(draft_id):
        fail(f"S2.3 {channel} reopen created another copy or changed the original")
    context.close()

    reset_copy(channel, draft_id)
    context, page, copy_id, copy_key = lose_copy(browser, token, channel, draft_id, draft_key)
    page.get_by_role("button", name="Save as a separate copy").click()
    page.wait_for_timeout(1000)
    copies = psql(f"select count(*) from user_content_drafts where user_id='{USER_A}' and channel='{channel}' and hook='Local1'")
    note(f"S2 retry {channel} copies={copies}")
    if copies != "1":
        fail(f"S2 {channel} unchanged retry did not keep a single copy")
    context.close()


def account_switch(browser, token_a, token_b, ids):
    context = browser.new_context(viewport={"width": 390, "height": 844})
    prepare(context, token_a)
    page = context.new_page()
    open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k8-post-8']}")
    page.wait_for_timeout(800)
    context.add_cookies([{"name": "next-auth.session-token", "value": token_b, "url": BASE}])
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    page.wait_for_timeout(900)
    locked = page.get_by_role("button", name="Start this account's editor").count()
    note(f"ACCOUNT switch locked={locked}")
    if not locked:
        fail("account switch did not lock the previous editor")
    status, body = api("/api/dashboard/content-drafts", token_b, "POST", {
        "editorUserId": USER_A, "clientDraftKey": "k8-post-8", "channel": "posts",
        "hook": "B write", "caption": "", "body": "B write", "offerId": None, "expectedVersion": 1,
    })
    note(f"ACCOUNT mismatch status={status} error={body.get('error')}")
    if status != 409 or body.get("error") != "EDITOR_SESSION_MISMATCH":
        fail("foreign editorUserId was not rejected")
    context.close()


def main():
    token_a = mint(USER_A, "a@example.test")
    token_b = mint(USER_B, "b@example.test")
    confirm_same_database(token_a)
    ids = seed()
    outside_id = psql(f"select id from user_content_drafts where user_id='{OUTSIDE}' and client_draft_key='k8-outside'")
    outside_before = draft_row(outside_id)
    note("OUTSIDE before " + outside_before)
    status, body = api("/api/products/search?q=camera&limit=5", token_a)
    note("SEARCH " + str(status))
    if status != 200:
        fail("real local product search failed")
    status, body = api("/api/offers/select", token_a, "POST", {
        "editorUserId": USER_A, "from": "posts", "promotionPlatform": "instagram",
        "item": {"source": "warriorplus", "external_id": "ext7", "title": "Camera Pro 7", "product_url": "https://example.test/camera-7"},
    })
    saved = body.get("saved") or {}
    note(f"API warriorplus status={status} source={saved.get('source')} external={saved.get('external_id')}")
    if status != 200 or saved.get("source") != "warriorplus" or saved.get("external_id") != "ext7":
        fail("warriorplus index lookup changed")
    grants_before = psql("select has_table_privilege('service_role', 'user_content_drafts', 'INSERT') || '|' || has_table_privilege('service_role', 'user_content_drafts', 'UPDATE')")
    try:
        psql("revoke insert on user_content_drafts from service_role")
        denied = psql("select has_table_privilege('service_role', 'user_content_drafts', 'INSERT')")
        note("GRANT denied insert=" + denied)
    finally:
        psql("grant insert on user_content_drafts to service_role")
        psql("grant update on user_content_drafts to service_role")
    grants_after = psql("select has_table_privilege('service_role', 'user_content_drafts', 'INSERT') || '|' || has_table_privilege('service_role', 'user_content_drafts', 'UPDATE')")
    note(f"GRANT before={grants_before} after={grants_after}")
    if grants_after != "true|true" and grants_after != grants_before:
        fail("denied-write grants were not restored")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)
        section1(browser, token_a, ids, "k8-post-8", "Post eight", OFFER_8, 1440)
        section1(browser, token_a, ids, "k8-post-none", "Post none", "", 1440)
        section1(browser, token_a, ids, "k8-post-8", "Post eight", OFFER_8, 390)
        delayed_and_explicit(browser, token_a, ids)
        section2(browser, token_a, "posts", ids["k8-copy-post"], "k8-copy-post")
        section2(browser, token_a, "reels", ids["k8-copy-reel"], "k8-copy-reel")
        account_switch(browser, token_a, token_b, ids)
        browser.close()
    outside_after = draft_row(outside_id)
    note("OUTSIDE after " + outside_after)
    if outside_after != outside_before or "Outside control" not in outside_after:
        fail("outside control row changed")
    psql(f"delete from user_content_drafts where user_id in ('{USER_A}', '{USER_B}') and (client_draft_key like 'k8-%' or hook in ('Local1','Next local','Later text','Other tab edit','First draft seven','Post eight edited','Post none edited','Post none chose seven'))")
    note(f"FAILURES {len(FAILURES)}")
    for item in FAILURES:
        note(" - " + item)
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
