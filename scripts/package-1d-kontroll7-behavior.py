#!/usr/bin/env python3
"""Kontroll 7 behavior checks against a local Next server and the isolated database."""
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("AUTOAFFI_BEHAVIOR_BASE", "http://127.0.0.1:3024")
WORKDIR = os.environ.get("AUTOAFFI_BEHAVIOR_WORKDIR", "/tmp/autoaffi-1d-kontroll7-work")
USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"
OFFER_8 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OFFER_9 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
FAILURES = []
LOG = []


def note(text):
    LOG.append(text)
    print(text, flush=True)


def fail(text):
    FAILURES.append(text)
    note("FAIL " + text)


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


def psql(sql):
    sock = os.environ.get("AUTOAFFI_SQL_SOCK", "")
    port = os.environ.get("AUTOAFFI_SQL_PORT", "")
    if not sock.startswith("/tmp/autoaffi-1d-kontroll") or "kontroll3" in sock or port in ("", "55463"):
        raise SystemExit("ABORT kontroll7 behavior script needs its own disposable database")
    return subprocess.check_output([
        "/usr/lib/postgresql/17/bin/psql", "-h", sock, "-p", port,
        "-U", "autoaffi", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql,
    ], text=True).strip()


def draft_row(draft_id):
    return psql(
        "select hook || '|' || version || '|' || coalesce(offer_id::text,'') || '|' || coalesce(offer_link,'') || '|' || coalesce(offer_state,'') || '|' || client_draft_key from user_content_drafts where id='"
        + draft_id
        + "'"
    )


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


def prepare(context, token):
    context.add_cookies([{"name": "next-auth.session-token", "value": token, "url": BASE}])
    context.add_init_script(
        """
        localStorage.setItem('autoaffi_tour_done','1');
        localStorage.setItem('autoaffi_creator_mode','beginner');
        localStorage.setItem('autoaffi_beginner_until', String(Date.now()+86400000));
        window.__copied = '';
        navigator.clipboard.writeText = async (text) => { window.__copied = String(text || ''); };
        """
    )


def open_page(page, path):
    page.goto(BASE + path, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(900)
    if page.get_by_role("button", name="Skip tour").count():
        page.get_by_role("button", name="Skip tour").click()
        page.wait_for_timeout(200)


def warrior_results():
    return {
        "results": [
            {
                "id": "ext7",
                "external_id": "ext7",
                "name": "Camera Pro 7",
                "title": "Camera Pro 7",
                "source": "warriorplus",
                "category": "camera",
                "productUrl": "https://example.test/camera-7",
                "product_url": "https://example.test/camera-7",
                "url": "https://example.test/camera-7",
            },
            {
                "id": "ext6",
                "external_id": "ext6",
                "name": "Camera Pro 6",
                "title": "Camera Pro 6",
                "source": "warriorplus",
                "category": "camera",
                "productUrl": "https://example.test/camera-6",
                "product_url": "https://example.test/camera-6",
                "url": "https://example.test/camera-6",
            },
        ]
    }


def mock_search(page):
    page.route("**/api/products/search**", lambda route: route.fulfill(
        status=200, content_type="application/json", body=json.dumps(warrior_results())
    ))


def copied(page):
    return page.evaluate("window.__copied || ''")


def offer_owner(offer_id):
    if not offer_id:
        return ""
    return psql("select user_id || '|' || coalesce(source,'') || '|' || coalesce(external_id,'') from user_offers where id='" + offer_id + "'")


def link_offer_id(url):
    marker = "/go/offer/"
    if marker not in url:
        return ""
    return url.split(marker, 1)[1].split("?", 1)[0].strip()


def switch_account(context, page, token):
    context.add_cookies([{"name": "next-auth.session-token", "value": token, "url": BASE}])
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    page.wait_for_timeout(900)


def start_own(page):
    page.get_by_role("button", name="Start this account's editor").click()
    page.wait_for_timeout(900)


def choose_guided(page):
    if page.get_by_text("Guided", exact=True).count():
        page.get_by_text("Guided", exact=True).click()
        page.wait_for_timeout(250)


def reels_search(page, query="camera"):
    page.get_by_placeholder("Search manually...").fill(query)
    page.wait_for_timeout(700)


def posts_search(page, query="camera"):
    if page.get_by_text("Content + sell a product").count():
        page.get_by_text("Content + sell a product").click()
    page.get_by_placeholder("ex: AI video tool, email course, membership...").fill(query)
    page.get_by_role("button", name="Search").click()
    page.wait_for_timeout(700)


def seed():
    psql("""
      insert into product_index (source, external_id, title, product_url, is_active, is_approved)
      values
        ('warriorplus', 'ext7', 'Camera Pro 7', 'https://example.test/camera-7', true, true),
        ('warriorplus', 'ext6', 'Camera Pro 6', 'https://example.test/camera-6', true, true)
      on conflict (source, external_id) do update set title=excluded.title, product_url=excluded.product_url, is_active=true, is_approved=true;
    """)
    psql(f"""
      insert into user_offers (id, user_id, source, title, is_primary, affiliate_link)
      values
        ('{OFFER_8}', '{USER_A}', 'byo', 'Offer 8', true, '/go/offer/{OFFER_8}'),
        ('{OFFER_9}', '{USER_A}', 'byo', 'Offer 9', false, '/go/offer/{OFFER_9}')
      on conflict (id) do update set title=excluded.title, user_id=excluded.user_id, affiliate_link=excluded.affiliate_link;
      delete from user_offers where user_id='{USER_B}';
      delete from user_content_drafts where client_draft_key like 'k7-%';
      delete from user_funnels where user_id in ('{USER_A}', '{USER_B}');
      insert into user_funnels (id, user_id, name, funnel_url)
      values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '{USER_A}', 'Private funnel A', 'https://private-a.invalid/funnel');
      insert into user_content_drafts (user_id, client_draft_key, channel, hook, caption, body, offer_id, offer_link, offer_state, version)
      values
        ('{USER_A}', 'k7-reel', 'reels', 'Reel base', '', 'Reel base', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-reel-none', 'reels', 'Reel none', '', 'Reel none', null, null, 'none', 1),
        ('{USER_A}', 'k7-reel-next', 'reels', 'Reel next', '', 'Reel next', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-post', 'posts', 'Post base', '', 'Post base', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-post-next', 'posts', 'Post next', '', 'Post next', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-conflict', 'posts', 'Conflict post', '', 'Conflict post', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-conflict-open', 'posts', 'Open conflict', '', 'Open conflict', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-other', 'posts', 'Other row', '', 'Other row', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-copy', 'posts', 'Copy post', '', 'Copy post', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1),
        ('{USER_A}', 'k7-reel-conflict', 'reels', 'Reel conflict', '', 'Reel conflict', '{OFFER_8}', '/go/offer/{OFFER_8}', 'attached', 1)
      on conflict (user_id, client_draft_key) do update set hook=excluded.hook, body=excluded.body, offer_id=excluded.offer_id, offer_link=excluded.offer_link, offer_state=excluded.offer_state, version=1;
    """)
    return {key: psql(f"select id from user_content_drafts where client_draft_key='{key}'") for key in [
        "k7-reel", "k7-reel-none", "k7-reel-next", "k7-post", "k7-post-next", "k7-conflict",
        "k7-conflict-open", "k7-other", "k7-copy", "k7-reel-conflict",
    ]}


def main():
    token_a = mint(USER_A, "a@example.test")
    token_b = mint(USER_B, "b@example.test")
    ids = seed()

    status, body = api("/api/offers/select", token_a, "POST", {
        "editorUserId": USER_A,
        "from": "posts",
        "promotionPlatform": "instagram",
        "item": {"source": "warriorplus", "external_id": "ext7", "title": "Camera Pro 7", "product_url": "https://example.test/camera-7"},
    })
    saved = body.get("saved") or {}
    note(f"API warriorplus ext7 status={status} source={saved.get('source')} external={saved.get('external_id')} id={saved.get('id')}")
    if status != 200 or saved.get("source") != "warriorplus" or saved.get("external_id") != "ext7":
        fail("warriorplus index lookup did not return source warriorplus and external_id ext7")
    a_ext7 = saved.get("id") or ""

    status, body = api("/api/offers/select", token_a, "POST", {
        "editorUserId": USER_A,
        "from": "posts",
        "item": {"source": "byo", "external_id": "https://example.test/own-link", "title": "Own link", "product_url": "https://example.test/own-link"},
    })
    byo = body.get("saved") or {}
    note(f"API byo status={status} source={byo.get('source')} external={byo.get('external_id')}")
    if status != 200 or byo.get("source") != "byo" or byo.get("external_id") != "https://example.test/own-link":
        fail("own-link select did not keep source byo and the product URL")

    status, body = api("/api/offers/select", token_b, "POST", {
        "editorUserId": USER_A,
        "from": "reels",
        "item": {"source": "warriorplus", "external_id": "ext7", "title": "Camera Pro 7", "product_url": "https://example.test/camera-7"},
    })
    b_offers = psql("select count(*) from user_offers where user_id='" + USER_B + "'")
    note(f"API mismatch status={status} error={body.get('error')} b_offers={b_offers}")
    if status != 409 or body.get("error") != "EDITOR_SESSION_MISMATCH":
        fail("foreign editorUserId was not rejected")

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)

        for width, height, label in ((1440, 900, "1440"), (390, 844, "390")):
            psql(f"delete from user_offers where user_id='{USER_B}'")
            context = browser.new_context(viewport={"width": width, "height": height})
            prepare(context, token_a)
            page = context.new_page()
            mock_search(page)
            open_page(page, f"/login/dashboard/content-optimizer/reels?draft={ids['k7-reel']}")
            choose_guided(page)
            page.locator("textarea").nth(0).fill("Reel account A")
            reels_search(page)
            page.get_by_text("Camera Pro 7", exact=True).first.click()
            page.wait_for_timeout(1200)
            if page.get_by_role("button", name="Copy link").count():
                page.get_by_role("button", name="Copy link").click()
                page.wait_for_timeout(200)
            a_clip = copied(page)
            a_offer = link_offer_id(a_clip)
            note(f"REELS A copy {label} clip={a_clip} owner={offer_owner(a_offer)} tracking={page.get_by_text('Verified Autoaffi tracking active').count()}")
            if offer_owner(a_offer).split("|")[0] != USER_A:
                fail(f"A did not copy A's own tracking link at {label}")

            switch_account(context, page, token_b)
            locked = page.get_by_text("This editor belongs to the account that opened it").count()
            if locked:
                start_own(page)
            choose_guided(page)
            tracking_b = page.get_by_text("Verified Autoaffi tracking active").count()
            copy_b = page.get_by_role("button", name="Copy link").count()
            page.evaluate("window.__copied = ''")
            if copy_b:
                page.get_by_role("button", name="Copy link").click()
                page.wait_for_timeout(200)
            b_clip = copied(page)
            b_offers = psql(f"select count(*) from user_offers where user_id='{USER_B}'")
            note(f"REELS B after start {label} locked={locked} tracking={tracking_b} copy={copy_b} clip={b_clip!r} b_offers={b_offers}")
            if b_clip and link_offer_id(b_clip) == a_offer:
                fail(f"B could still copy A's tracking link at {label}")
            if tracking_b and b_clip and offer_owner(link_offer_id(b_clip)).split("|")[0] != USER_B:
                fail(f"B saw tracking for a link that is not B's at {label}")

            reels_search(page)
            if page.get_by_text("Camera Pro 7", exact=True).count():
                page.get_by_text("Camera Pro 7", exact=True).first.click()
                page.wait_for_timeout(1200)
            page.evaluate("window.__copied = ''")
            if page.get_by_role("button", name="Copy link").count():
                page.get_by_role("button", name="Copy link").click()
                page.wait_for_timeout(200)
            b_own = copied(page)
            b_own_offer = link_offer_id(b_own)
            note(f"REELS B own choice {label} clip={b_own} owner={offer_owner(b_own_offer)}")
            if b_own_offer and offer_owner(b_own_offer).split("|")[0] != USER_B:
                fail(f"B copied a link that does not belong to B at {label}")
            if b_own_offer and b_own_offer == a_offer:
                fail(f"B copied A's offer id at {label}")

            switch_account(context, page, token_a)
            if page.get_by_role("button", name="Start this account's editor").count():
                start_own(page)
            a_draft = draft_row(ids["k7-reel"])
            note(f"REELS back to A {label} sql={a_draft}")
            if "Reel base" not in a_draft and "Reel account A" not in a_draft:
                fail(f"A's saved reel draft disappeared at {label}")
            context.close()

        # Files, funnel, and a late funnel response
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        held_funnels = []
        holding_funnels = {"on": False}

        def hold_funnels(route):
            if holding_funnels["on"]:
                held_funnels.append(route)
                return
            route.continue_()

        page.route("**/api/user-funnels", hold_funnels)
        open_page(page, "/login/dashboard/content-optimizer/reels")
        if page.get_by_text("Manual", exact=True).count():
            page.get_by_text("Manual", exact=True).click()
            page.wait_for_timeout(300)
        image = Path(tempfile.gettempdir()) / "private-client-a.png"
        video = Path(tempfile.gettempdir()) / "private-film-a.mp4"
        image.write_bytes(b"png")
        video.write_bytes(b"mp4")
        inputs = page.locator("input[type=file]")
        if inputs.count() >= 2:
            inputs.nth(0).set_input_files(str(image))
            inputs.nth(1).set_input_files(str(video))
            page.wait_for_timeout(300)
        names_before = page.get_by_text("private-client-a.png").count() + page.get_by_text("private-film-a.mp4").count()
        if page.get_by_text("Funnel", exact=True).count():
            page.get_by_text("Funnel", exact=True).first.click()
            page.wait_for_timeout(500)
        if page.get_by_text("Private funnel A").count():
            page.get_by_text("Private funnel A").click()
            page.wait_for_timeout(200)
        funnel_before = page.locator("input[placeholder='https://your-funnel.com']").input_value() if page.locator("input[placeholder='https://your-funnel.com']").count() else ""
        note(f"REELS A files={names_before} funnel={funnel_before!r}")
        holding_funnels["on"] = True
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_timeout(200)
        switch_account(context, page, token_b)
        holding_funnels["on"] = False
        if page.get_by_role("button", name="Start this account's editor").count():
            start_own(page)
        for route in held_funnels:
            route.fulfill(status=200, content_type="application/json", body=json.dumps({
                "funnels": [{"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "name": "Private funnel A", "funnel_url": "https://private-a.invalid/funnel"}]
            }))
        page.wait_for_timeout(600)
        if page.get_by_text("Manual", exact=True).count():
            page.get_by_text("Manual", exact=True).click()
            page.wait_for_timeout(250)
        names_after = page.get_by_text("private-client-a.png").count() + page.get_by_text("private-film-a.mp4").count()
        file_values = page.evaluate("""() => Array.from(document.querySelectorAll('input[type=file]')).map((input) => input.value)""")
        if page.get_by_text("Funnel", exact=True).count():
            page.get_by_text("Funnel", exact=True).first.click()
            page.wait_for_timeout(300)
        funnel_after = page.locator("input[placeholder='https://your-funnel.com']").input_value() if page.locator("input[placeholder='https://your-funnel.com']").count() else ""
        funnel_name_after = page.get_by_text("Private funnel A").count()
        note(f"REELS B files={names_after} inputs={file_values} funnel={funnel_after!r} name={funnel_name_after}")
        if names_after or any(file_values) or "private-a.invalid" in funnel_after or funnel_name_after:
            fail("B still saw A's files or funnel after the account switch")
        context.close()

        # Two tabs lock after the account changes
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        posts = context.new_page()
        reels = context.new_page()
        open_page(posts, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-post']}")
        open_page(reels, f"/login/dashboard/content-optimizer/reels?draft={ids['k7-reel']}")
        choose_guided(reels)
        context.add_cookies([{"name": "next-auth.session-token", "value": token_b, "url": BASE}])
        posts.evaluate("window.dispatchEvent(new Event('focus'))")
        reels.evaluate("window.dispatchEvent(new Event('focus'))")
        posts.wait_for_timeout(900)
        reels.wait_for_timeout(400)
        note(f"TABS posts_lock={posts.get_by_text('This editor belongs to the account that opened it').count()} reels_lock={reels.get_by_text('This editor belongs to the account that opened it').count()}")
        if not posts.get_by_text("This editor belongs to the account that opened it").count() or not reels.get_by_text("This editor belongs to the account that opened it").count():
            fail("account switch did not lock both local tabs")
        context.close()

        # One Reels click, held select, save must not keep product 8
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        mock_search(page)
        held = []
        holding = {"on": False}
        selects = []

        def hold_select(route):
            if route.request.method == "POST":
                selects.append(route.request.post_data or "")
                if holding["on"]:
                    held.append(route)
                    return
            route.continue_()

        page.route("**/api/offers/select", hold_select)
        open_page(page, f"/login/dashboard/content-optimizer/reels?draft={ids['k7-reel']}")
        choose_guided(page)
        page.locator("textarea").nth(0).fill("guided before")
        reels_search(page)
        holding["on"] = True
        page.get_by_text("Camera Pro 7", exact=True).first.click()
        page.wait_for_timeout(500)
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(700)
        blocked = page.get_by_text("The product is still being read").count()
        sql_held = draft_row(ids["k7-reel"])
        note(f"REELS held select calls={len(selects)} blocked={blocked} sql={sql_held}")
        if len(selects) != 1:
            fail(f"one Reels click started {len(selects)} select calls")
        if OFFER_8 not in sql_held or "guided before" in sql_held:
            fail("Reels saved the previous product while the new choice was still waiting")
        holding["on"] = False
        for route in held:
            route.continue_()
        page.wait_for_timeout(1200)
        page.locator("textarea").nth(0).fill("guided after")
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(1000)
        sql_after = draft_row(ids["k7-reel"])
        note(f"REELS after release sql={sql_after}")
        if OFFER_8 in sql_after or "guided after" not in sql_after:
            fail("Reels did not save the confirmed product 7")
        context.close()

        # Same product on the next Reels draft
        context = browser.new_context(viewport={"width": 390, "height": 844})
        prepare(context, token_a)
        page = context.new_page()
        mock_search(page)
        open_page(page, f"/login/dashboard/content-optimizer/reels?draft={ids['k7-reel']}")
        choose_guided(page)
        reels_search(page)
        page.get_by_text("Camera Pro 7", exact=True).first.click()
        page.wait_for_timeout(1100)
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(900)
        open_page(page, "/login/dashboard/content-optimizer/reels")
        page.wait_for_timeout(600)
        next_card = page.locator("#my-drafts").get_by_text("Reel next")
        if next_card.count():
            next_card.first.locator("xpath=ancestor::*[.//button[contains(., 'Continue editing')]][1]").get_by_role("button", name="Continue editing").click()
            page.wait_for_timeout(800)
        choose_guided(page)
        reels_search(page)
        page.get_by_text("Camera Pro 7", exact=True).first.click()
        page.wait_for_timeout(1100)
        page.locator("textarea").nth(0).fill("Reel next edited")
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(1000)
        sql_next = draft_row(ids["k7-reel-next"])
        note(f"REELS same product next draft sql={sql_next}")
        if OFFER_8 in sql_next or "Reel next edited" not in sql_next:
            fail("Reels kept the previous draft product after choosing the same product again")
        context.close()

        # Posts double click, second product, search unlock, same product next draft
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        mock_search(page)
        held = []
        holding = {"on": False}
        selects = []

        def hold_posts_select(route):
            if route.request.method == "POST":
                selects.append(route.request.post_data or "")
                if holding["on"]:
                    held.append(route)
                    return
            route.continue_()

        page.route("**/api/offers/select", hold_posts_select)
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-post']}")
        page.locator("textarea").nth(0).fill("Post base")
        posts_search(page)
        holding["on"] = True
        page.get_by_role("button", name="Result 1").click()
        page.get_by_role("button", name="Result 1").click()
        page.wait_for_timeout(400)
        note(f"POSTS double click held calls={len(selects)}")
        if len(selects) != 1:
            fail(f"Posts double click started {len(selects)} select calls")
        holding["on"] = False
        for route in held:
            route.continue_()
        held.clear()
        page.wait_for_timeout(1100)
        page.locator("textarea").nth(0).fill("Post double")
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(1000)
        sql_double = draft_row(ids["k7-post"])
        note(f"POSTS double click sql={sql_double} blocked={page.get_by_text('The product is still being read').count()}")
        if "Post double" not in sql_double or OFFER_8 in sql_double:
            fail("Posts double click left save blocked or kept product 8")

        holding["on"] = True
        page.get_by_role("button", name="Result 2").click()
        page.get_by_role("button", name="Result 2").click()
        page.wait_for_timeout(300)
        page.locator("textarea").nth(0).fill("Post switch")
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(600)
        sql_switch_held = draft_row(ids["k7-post"])
        note(f"POSTS switch held sql={sql_switch_held} blocked={page.get_by_text('The product is still being read').count()}")
        if "Post switch" in sql_switch_held:
            fail("Posts saved while product 6 was still waiting")
        holding["on"] = False
        for route in held:
            route.continue_()
        held.clear()
        page.wait_for_timeout(1100)
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(1000)
        sql_switch = draft_row(ids["k7-post"])
        offer6 = psql(f"select id from user_offers where user_id='{USER_A}' and external_id='ext6' order by updated_at desc limit 1")
        note(f"POSTS switch sql={sql_switch} offer6={offer6}")
        if offer6 not in sql_switch or "Post switch" not in sql_switch:
            fail("Posts did not save product 6 after the waiting choice finished")
        context.close()

        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        held_search = []
        holding_search = {"on": True}

        def hold_search(route):
            if holding_search["on"]:
                held_search.append(route)
                return
            route.fulfill(status=200, content_type="application/json", body=json.dumps(warrior_results()))

        page.route("**/api/products/search**", hold_search)
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-post-next']}")
        posts_search(page, "camera")
        page.get_by_role("button", name="New draft").click()
        page.wait_for_timeout(300)
        holding_search["on"] = False
        for route in held_search:
            route.fulfill(status=200, content_type="application/json", body=json.dumps(warrior_results()))
        page.wait_for_timeout(700)
        search_button = page.get_by_role("button", name="Search")
        searching = page.get_by_role("button", name="Searching…").count()
        disabled = search_button.is_disabled() if search_button.count() else True
        note(f"POSTS search unlock searching={searching} disabled={disabled}")
        if searching or disabled:
            fail("Posts search button stayed locked after New draft")
        context.close()

        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        mock_search(page)
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-post']}")
        posts_search(page)
        page.get_by_role("button", name="Result 1").click()
        page.wait_for_timeout(1100)
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(800)
        open_page(page, "/login/dashboard/content-optimizer/posts")
        page.wait_for_timeout(500)
        card = page.locator("#my-drafts").get_by_text("Post next")
        if card.count():
            card.first.locator("xpath=ancestor::*[.//button[contains(., 'Continue editing')]][1]").get_by_role("button", name="Continue editing").click()
            page.wait_for_timeout(800)
        posts_search(page)
        page.get_by_role("button", name="Result 1").click()
        page.wait_for_timeout(1100)
        page.locator("textarea").nth(0).fill("Post next edited")
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(1000)
        sql_post_next = draft_row(ids["k7-post-next"])
        note(f"POSTS same product next draft sql={sql_post_next}")
        if OFFER_8 in sql_post_next or "Post next edited" not in sql_post_next:
            fail("Posts kept the previous draft product after choosing the same product again")
        context.close()

        # Direct 409, replace, then a normal save. Also cancel, 503, third version, open conflict, draft switch.
        def conflict_flow(channel, draft_key, width):
            draft_id = ids[draft_key]
            context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844})
            prepare(context, token_a)
            page = context.new_page()
            if channel == "reels":
                page.route("**/api/products/search**", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps({"results": []})))
            open_page(page, f"/login/dashboard/content-optimizer/{channel}?draft={draft_id}")
            if channel == "reels":
                choose_guided(page)
            page.locator("textarea").nth(0).fill("Local1")
            api("/api/dashboard/content-drafts", token_a, "POST", {
                "editorUserId": USER_A, "clientDraftKey": draft_key, "channel": channel,
                "hook": "Server2", "caption": "", "body": "Server2", "offerId": OFFER_9, "expectedVersion": 1,
            })
            page.get_by_role("button", name="Save changes").click()
            page.wait_for_timeout(800)
            page.once("dialog", lambda dialog: dialog.accept())
            page.get_by_role("button", name="Replace the newer saved version").click()
            page.wait_for_timeout(1000)
            after_replace = draft_row(draft_id)
            replace_left = page.get_by_role("button", name="Replace the newer saved version").count()
            save_disabled = page.get_by_role("button", name="Save changes").is_disabled()
            page.locator("textarea").nth(0).fill("Next edit")
            page.wait_for_timeout(200)
            if not page.get_by_role("button", name="Save changes").is_disabled():
                page.get_by_role("button", name="Save changes").click()
                page.wait_for_timeout(900)
            after_next = draft_row(draft_id)
            note(f"CONFLICT {channel} replace={after_replace} buttons={replace_left} disabled={save_disabled} next={after_next}")
            if "Local1|3|" not in after_replace or replace_left or save_disabled:
                fail(f"{channel} stayed locked after a confirmed replace")
            if "Next edit|4|" not in after_next:
                fail(f"{channel} next save did not reach version 4")
            context.close()

        conflict_flow("posts", "k7-conflict", 1440)
        conflict_flow("reels", "k7-reel-conflict", 390)

        psql(f"update user_content_drafts set hook='Open conflict', body='Open conflict', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['k7-conflict-open']}'")
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-conflict-open']}")
        page.locator("textarea").nth(0).fill("Open local")
        page.wait_for_timeout(300)
        api("/api/dashboard/content-drafts", token_a, "POST", {
            "editorUserId": USER_A, "clientDraftKey": "k7-conflict-open", "channel": "posts",
            "hook": "Open server", "caption": "", "body": "Open server", "offerId": OFFER_9, "expectedVersion": 1,
        })
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-conflict-open']}")
        page.wait_for_timeout(800)
        note(f"OPEN conflict buttons={page.get_by_role('button', name='Replace the newer saved version').count()} text={page.locator('textarea').nth(0).input_value()!r}")
        if page.get_by_role("button", name="Replace the newer saved version").count():
            page.once("dialog", lambda dialog: dialog.accept())
            page.get_by_role("button", name="Replace the newer saved version").click()
            page.wait_for_timeout(900)
            page.locator("textarea").nth(0).fill("Open next")
            page.get_by_role("button", name="Save changes").click()
            page.wait_for_timeout(900)
        note(f"OPEN conflict sql={draft_row(ids['k7-conflict-open'])}")
        context.close()

        psql(f"update user_content_drafts set hook='Conflict post', body='Conflict post', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['k7-conflict']}'")
        context = browser.new_context(viewport={"width": 390, "height": 844})
        prepare(context, token_a)
        page = context.new_page()
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-conflict']}")
        page.locator("textarea").nth(0).fill("Keep local 503")
        api("/api/dashboard/content-drafts", token_a, "POST", {
            "editorUserId": USER_A, "clientDraftKey": "k7-conflict", "channel": "posts",
            "hook": "Other tab", "caption": "", "body": "Other tab", "offerId": OFFER_9, "expectedVersion": 1,
        })
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(700)
        page.once("dialog", lambda dialog: dialog.dismiss())
        page.get_by_role("button", name="Replace the newer saved version").click()
        page.wait_for_timeout(400)
        note(f"CANCEL sql={draft_row(ids['k7-conflict'])} text={page.locator('textarea').nth(0).input_value()!r}")
        if "Other tab|2|" not in draft_row(ids["k7-conflict"]):
            fail("cancelled replace changed the server row")
        psql("revoke update on user_content_drafts from service_role")
        try:
            page.once("dialog", lambda dialog: dialog.accept())
            page.get_by_role("button", name="Replace the newer saved version").click()
            page.wait_for_timeout(900)
            note(f"503 sql={draft_row(ids['k7-conflict'])} message={page.get_by_text('We couldn’t save your draft').count()}")
            if "Other tab|2|" not in draft_row(ids["k7-conflict"]):
                fail("503 replace changed the server row")
        finally:
            psql("grant update on user_content_drafts to service_role")
        api("/api/dashboard/content-drafts", token_a, "POST", {
            "editorUserId": USER_A, "clientDraftKey": "k7-conflict", "channel": "posts",
            "hook": "Third tab", "caption": "", "body": "Third tab", "offerId": OFFER_9, "expectedVersion": 2,
        })
        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="Replace the newer saved version").click()
        page.wait_for_timeout(900)
        note(f"THIRD sql={draft_row(ids['k7-conflict'])} conflict={page.get_by_role('button', name='Replace the newer saved version').count()}")
        if "Third tab|3|" not in draft_row(ids["k7-conflict"]):
            fail("a later server version was overwritten")
        open_page(page, "/login/dashboard/content-optimizer/posts")
        page.wait_for_timeout(500)
        other = page.locator("#my-drafts").get_by_text("Other row")
        if other.count():
            other.first.locator("xpath=ancestor::*[.//button[contains(., 'Continue editing')]][1]").get_by_role("button", name="Continue editing").click()
            page.wait_for_timeout(700)
        note(f"SWITCH conflict_buttons={page.get_by_role('button', name='Replace the newer saved version').count()} save_disabled={page.get_by_role('button', name='Save changes').is_disabled() if page.get_by_role('button', name='Save changes').count() else 'missing'}")
        if page.get_by_role("button", name="Replace the newer saved version").count():
            fail("draft switch kept the previous conflict lock")
        context.close()

        # Denied copy and lost copy response
        psql(f"update user_content_drafts set hook='Copy post', body='Copy post', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['k7-copy']}'")
        psql("delete from user_content_drafts where client_draft_key like 'draft-posts-%' and hook='Copy local'")
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-copy']}")
        page.locator("textarea").nth(0).fill("Copy local")
        api("/api/dashboard/content-drafts", token_a, "POST", {
            "editorUserId": USER_A, "clientDraftKey": "k7-copy", "channel": "posts",
            "hook": "Copy other", "caption": "", "body": "Copy other", "offerId": OFFER_9, "expectedVersion": 1,
        })
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(800)
        psql("revoke insert on user_content_drafts from service_role")
        try:
            page.get_by_role("button", name="Save as a separate copy").click()
            page.wait_for_timeout(900)
            choices = page.get_by_role("button", name="Save as a separate copy").count()
            note(f"COPY denied choices={choices} original={draft_row(ids['k7-copy'])} text={page.locator('textarea').nth(0).input_value()!r}")
            if not choices or "Copy other|2|" not in draft_row(ids["k7-copy"]) or page.locator("textarea").nth(0).input_value() != "Copy local":
                fail("denied copy hid the conflict choices or changed the original")
        finally:
            psql("grant insert on user_content_drafts to service_role")

        lost = {"on": True}

        def lose_copy(route):
            if route.request.method == "POST" and lost["on"]:
                route.fetch()
                route.abort()
                return
            route.continue_()

        page.route("**/api/dashboard/content-drafts", lose_copy)
        if page.get_by_role("button", name="Save as a separate copy").count():
            page.get_by_role("button", name="Save as a separate copy").click()
            page.wait_for_timeout(1000)
        else:
            fail("lost copy could not be retried because the conflict choices were gone")
        copies_after_loss = psql("select count(*) from user_content_drafts where user_id='" + USER_A + "' and hook='Copy local'")
        choices = page.get_by_role("button", name="Save as a separate copy").count()
        note(f"COPY lost copies={copies_after_loss} choices={choices} message={page.get_by_text('The copy result is unclear').count()}")
        lost["on"] = False
        if choices:
            page.get_by_role("button", name="Save as a separate copy").click()
            page.wait_for_timeout(1000)
        copies_after_retry = psql("select count(*) from user_content_drafts where user_id='" + USER_A + "' and hook='Copy local'")
        note(f"COPY retry copies={copies_after_retry} original={draft_row(ids['k7-copy'])}")
        if copies_after_retry != "1" or "Copy other|2|" not in draft_row(ids["k7-copy"]):
            fail("copy retry did not leave exactly one copy and the original")
        context.close()

        psql(f"update user_content_drafts set hook='Copy post', body='Copy post', offer_id='{OFFER_8}', offer_link='/go/offer/{OFFER_8}', offer_state='attached', version=1 where id='{ids['k7-copy']}'")
        psql("delete from user_content_drafts where user_id='" + USER_A + "' and hook='Copy local'")
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        prepare(context, token_a)
        page = context.new_page()
        open_page(page, f"/login/dashboard/content-optimizer/posts?draft={ids['k7-copy']}")
        page.locator("textarea").nth(0).fill("Copy local")
        api("/api/dashboard/content-drafts", token_a, "POST", {
            "editorUserId": USER_A, "clientDraftKey": "k7-copy", "channel": "posts",
            "hook": "Copy other", "caption": "", "body": "Copy other", "offerId": OFFER_9, "expectedVersion": 1,
        })
        page.get_by_role("button", name="Save changes").click()
        page.wait_for_timeout(800)
        lost = {"on": True}

        def lose_fresh_copy(route):
            if route.request.method == "POST" and lost["on"]:
                route.fetch()
                route.abort()
                return
            route.continue_()

        page.route("**/api/dashboard/content-drafts", lose_fresh_copy)
        page.get_by_role("button", name="Save as a separate copy").click()
        page.wait_for_timeout(1000)
        copies_after_loss = psql("select count(*) from user_content_drafts where user_id='" + USER_A + "' and hook='Copy local'")
        choices = page.get_by_role("button", name="Save as a separate copy").count()
        note(f"COPY lost copies={copies_after_loss} choices={choices}")
        lost["on"] = False
        if choices:
            page.get_by_role("button", name="Save as a separate copy").click()
            page.wait_for_timeout(1000)
        else:
            fail("lost copy could not be retried because the conflict choices were gone")
        copies_after_retry = psql("select count(*) from user_content_drafts where user_id='" + USER_A + "' and hook='Copy local'")
        note(f"COPY retry copies={copies_after_retry} original={draft_row(ids['k7-copy'])}")
        if copies_after_retry != "1" or "Copy other|2|" not in draft_row(ids["k7-copy"]):
            fail("copy retry did not leave exactly one copy and the original")
        context.close()

        browser.close()

    note(f"FAILURES {len(FAILURES)}")
    for item in FAILURES:
        note(" - " + item)
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
