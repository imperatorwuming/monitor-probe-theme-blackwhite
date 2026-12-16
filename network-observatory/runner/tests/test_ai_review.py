import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native


class AIReviewTests(unittest.TestCase):
    def test_page_signals(self):
        for name, body, expected in [
            ("Claude", "<title>Claude</title> Sign in or create an account", "reachable"),
            ("Claude", "Unfortunately, Claude isn&#39;t available here.", "restricted"),
            ("MetaAI", "Meta AI isn’t available yet in your country", "restricted"),
            ("MetaAI", "AbraRateLimitedErrorRoot AbraHomeRootConversationQuery", "rate-limited"),
            ("MetaAI", "AbraHomeRoot.react", "reachable"),
            ("MetaAI", "<script>Meta AI isn't available yet in your country</script>", "unknown"),
        ]:
            self.assertEqual(native.service_signal(name, 200, body)["status"], expected)
        for address in ("/app-unavailable-in-region", "https://claude.com/app-unavailable-in-region/"):
            self.assertEqual(native.service_signal("Claude", 302, "", address)["status"], "restricted")

    def test_anonymous_api_requires_exact_auth_error(self):
        for name, body in [("Claude", '{"error":{"type":"authentication_error"}}'),
                           ("MetaAI", '{"error":"Authentication required"}')]:
            for http, payload, signal, expected in [
                (401, body, "", "auth-required"), (401, body, "cf-header", "unconfirmed"),
                (401, "Unauthorized", "", "unconfirmed"), (401, '{"error":"private"}', "", "unconfirmed"),
                (403, body, "", "unconfirmed"), (200, body, "", "unconfirmed"), (0, "", "timeout", "failed"),
            ]:
                with patch.object(native, "service_request", return_value=(http, payload, "", "", signal)) as request:
                    row = native.api_signal(name, "6", {}, None)
                    request.assert_called_once_with(native.AI_APIS[name], "6", {}, None)
                    self.assertEqual(row, {"api": expected, **({"apiHttpStatus": http} if http else {})})

    def test_review_is_optional_and_scoped_to_ambiguous_pages(self):
        for name, state, deep, api, browser in [
            ("Claude", "challenge", False, True, False), ("MetaAI", "unknown", True, True, True),
            ("Claude", "denied", True, True, True), ("Gemini", "challenge", True, False, False),
            ("MetaAI", "reachable", True, False, False), ("Claude", "restricted", True, False, False),
            ("Claude", "rate-limited", True, False, False), ("MetaAI", "failed", True, False, False),
        ]:
            with patch.object(native, "probe_service", return_value={"status": state}), \
                    patch.object(native, "api_signal", return_value={"api": "failed"}) as check, \
                    patch.object(native, "browser_check", return_value="login") as render:
                row = native.assess_service(name, "4", {}, None, None, deep)
                self.assertEqual((check.called, render.called, "browser" in row), (api, browser, browser))
        for options, expected in [({}, (False, False)), ({"aiReview": True}, (False, True)),
                                  ({"aiReview": True, "browserCheck": "true"}, (False, True)),
                                  ({"aiReview": True, "browserCheck": True}, (True, True))]:
            with patch.object(native, "home_diagnostics") as diagnostics:
                native.measure({"operation": "media-unlock", "options": {"family": "6", **options}})
                diagnostics.assert_called_once_with("media-unlock", "6", *expected)

    def test_precedence_and_preserving_evidence(self):
        for browser, expected in [
            ("missing", "api-reachable"), ("challenge", "api-reachable"), ("timeout", "api-reachable"),
            ("no-family", "api-reachable"), ("low-memory", "api-reachable"), ("error", "api-reachable"),
            ("restricted", "restricted"), ("login", "reachable"), ("composer", "reachable"),
            ("rate-limited", "rate-limited"),
        ]:
            raw = {"status": "challenge", "api": "auth-required", "apiHttpStatus": 401, "browser": browser}
            result = native.media_result({}, "", [], {"MetaAI": raw})
            self.assertEqual(result["services"]["MetaAI"], {"status": expected})
            self.assertEqual(result["mediaEvidence"]["MetaAI"]["service"], raw)
        raw = {"status": "challenge", "api": "auth-required", "region": "CN", "browser": "login"}
        self.assertEqual(native.ai_verdict("Claude", raw, None, [])[0]["status"], "restricted")

    def test_browser_guards_and_visible_signals(self):
        page = {"origin": "https://www.meta.ai", "title": "Meta AI", "editable": True, "text": "Ask Meta AI"}
        self.assertEqual(native.rendered_signal("MetaAI", page), "composer")
        for update, expected in [({"origin": "https://www.meta.ai.example"}, "unknown"),
                                 ({"text": "Log in with Facebook"}, "login"),
                                 ({"text": "Meta AI isn't available yet in your country. Log in"}, "restricted"),
                                 ({"title": "Just a moment..."}, "challenge")]:
            self.assertEqual(native.rendered_signal("MetaAI", {**page, **update}), expected)
        with patch.object(native, "execute", return_value=(0, "127.0.0.1\n198.19.2.1\n::1\n2606:4700:4700::1111", "")):
            self.assertEqual(native.browser_pins("Claude", "4", {}), {})
            self.assertEqual(native.browser_pins("Claude", "6", {})["claude.ai"], "[2606:4700:4700::1111]")
        with patch.object(native, "browser_path", return_value=None):
            self.assertEqual(native.browser_check("MetaAI", "6", {}), "missing")

    @unittest.skipUnless(os.environ.get("BLACKWHITE_TEST_CHROME") == "1", "optional isolated Chromium test")
    def test_real_browser_offline_fixture(self):
        # Only a local data page; supply the test origin in lieu of a TLS server.
        for name, markup, expected in [
            ("Claude", "<title>Claude</title>Sign in to Claude", "login"),
            ("MetaAI", "<title>Meta AI</title><body><script>setTimeout(()=>document.body.innerText=\"Meta AI isn't available yet in your country\",300)</script>", "restricted"),
            ("MetaAI", "<title>Meta AI</title>Ask Meta AI<textarea></textarea>", "composer"),
        ]:
            with tempfile.TemporaryDirectory() as root, patch.object(native, "browser_pins", return_value={"fixture.invalid": "127.0.0.1"}), \
                    patch.object(native, "urlsplit", return_value=type("Fixture", (), {"hostname": "fixture.invalid"})), patch.dict(native.DIRECT_SERVICES, {name: "data:text/html," + quote(markup)}), \
                    patch.object(native, "_VISIBLE_PAGE", native._VISIBLE_PAGE.replace("location.origin", repr("https://" + native.BROWSER_HOSTS[name][0]))):
                self.assertEqual(native.browser_check(name, "4", {"TMPDIR": root, "PATH": "/usr/bin:/bin"}), expected)
                self.assertEqual(list(Path(root).iterdir()), [])
