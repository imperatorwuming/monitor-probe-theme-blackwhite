import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agent
import native

IP_ENTRY_FIXTURE = b'''db_maxmind(){
local RESPONSE=$(curl $CurlARG -Ls -$1 -m 10 "https://ipinfo.check.place/$IP?lang=$YY")
}

db_others(){
curl $CurlARG -sL -$1 -m 10 "https://ipinfo.check.place/$IP?db=scamalytics"
curl $CurlARG -sL -$1 -m 10 "https://ipinfo.check.place/$IP?db=abuseipdb"
[[ -n ${ipapi[scorenum]} ]]&&ipapi[score]=0
}

db_dbip(){
local tmpcurlarg="$CurlARG"
if [[ $IP == *:* ]];then
tmpcurlarg=""
fi
}

save_json(){
local head_updates=""
ipjson=$(echo "$ipjson"|jq "$head_updates$basic_updates$type_updates$score_updates$factor_updates$media_updates$mail_updates.")
}

clean_ansi(){
printf '%s' "$1"
}
factor_bool(){
printf ''
}

check_IP(){
countRunTimes
db_maxmind $2
db_dbip
MediaUnlockTest_TikTok $2
OpenAITest $2
check_mail
[[ $2 -eq 4 ]]&&check_dnsbl "$IP" 50
if [[ $mode_lite -eq 0 ]];then
local ip_report=$(show_head
)
fi
local report_link=""
}

get_ipv4
get_ipv6
is_valid_ipv4 $IPV4
is_valid_ipv6 $IPV6
get_opts "$@"
show_ad
[[ $IPV4work -ne 0 ]]&&check_IP "$IPV4" 4
'''

def mihomo_fixture():
    functions = ["\nfunction " + fn + "(){ :; }" for group in native.MEDIA_GROUPS.values() for fn, _ in group.values()]
    return ("#!/bin/bash\n" + "".join(functions) +
            "\ngenerate_random_user_agent\nadapt_locale\ncheck_connectivity\ncheck_mail\ncheck_dnsbl\n").encode()


class HomeDiagnosticsTests(unittest.TestCase):
    def test_official_agent_executable_and_custom_systemd_install(self):
        with tempfile.TemporaryDirectory() as root:
            proc = Path(root)
            process = proc / "208"
            process.mkdir()
            (process / "comm").write_text("agent\n")
            command = process / "cmdline"
            command.write_bytes(b"\0".join((b"/opt/monitor/agent", b"--month-rotate", b"25", b"")))
            self.assertEqual(agent.reset_day(proc), 25)

            unrelated = proc / "209"
            unrelated.mkdir()
            (unrelated / "comm").write_text("agent\n")
            (unrelated / "cmdline").write_bytes(b"/usr/bin/agent\0--month-rotate=3\0")
            (unrelated / "cgroup").write_text("0::/system.slice/unrelated.service\n")
            self.assertEqual(agent.reset_day(proc), 25)

            command.write_bytes(b"/srv/vps-agent/agent\0--month-rotate=26\0")
            (process / "cgroup").write_text("0::/system.slice/monitor-agent.service\n")
            self.assertEqual(agent.reset_day(proc), 26)

            command.write_bytes(b"/home/monitor/.local/share/monitor/agent\0--month-rotate=27\0")
            self.assertEqual(agent.reset_day(proc), 27)
            (unrelated / "cmdline").write_bytes(b"/opt/monitor/agent\0--month-rotate=3\0")
            self.assertIsNone(agent.reset_day(proc))

    def test_agent_flag_overrides_and_short_month_cycle(self):
        with tempfile.TemporaryDirectory() as root:
            proc = Path(root)
            process = proc / "208"
            process.mkdir()
            (process / "comm").write_text("monitor-agent\n")
            command = process / "cmdline"
            command.write_bytes(b"\0".join([b"monitor-agent", b"--token", b"private", b"--month-rotate", b"31", b""]))
            self.assertEqual(agent.reset_day(proc), 31)
            command.write_bytes(b"monitor-agent\0--month-rotate=15\0")
            self.assertEqual(agent.reset_day(proc), 15)
            (process / "environ").write_bytes(b"TOKEN=private\0AGENT_MONTH_ROTATE=28\0")
            self.assertEqual(agent.reset_day(proc), 28)
            command.write_bytes(b"monitor-agent\0--config=/path\0--month-rotate=15\0")
            self.assertIsNone(agent.reset_day(proc))
            command.write_bytes(b"monitor-agent\0--month-rotate=0\0")
            (process / "environ").unlink()
            self.assertIsNone(agent.reset_day(proc))
        self.assertEqual(agent.cycle(31, date(2026, 2, 27))["elapsed"], 27)
        self.assertEqual(agent.cycle(31, date(2026, 2, 27))["total"], 29)
        self.assertEqual(agent.cycle(31, date(2026, 3, 1))["elapsed"], 0)
        self.assertEqual(agent.cycle(31, date(2026, 3, 1))["total"], 30)

    def test_check_uses_pinned_sources_requested_family_and_safe_result(self):
        region_payload = b"pinned script fixture\nRunScript\n"
        ip_digest = hashlib.sha256(IP_ENTRY_FIXTURE).hexdigest()
        region_digest = hashlib.sha256(region_payload).hexdigest()
        report = {
            "Info": {"used": "US", "registered": "GB", "organization": "private"},
            "Type": {"Usage": {"IP2LOCATION": "Hosting", "IPinfo": "ISP", "AbuseIPDB": "Mobile ISP"}, "Company": {"ipapi": "Line ISP"}},
            "Score": {"ipapi": "3.52%", "IP2LOCATION": 3, "AbuseIPDB": 0, "SCAMALYTICS": 63},
            "IP": "192.0.2.13",
            "Media": {
                "Netflix": {"Status": "x1b[42mx1b[37m Yes x1b[0m", "Region": " US ", "Type": "x1b[43mx1b[37m ViaDNS x1b[0m"},
                "Youtube": {"Status": "Yes", "Region": "US", "Type": "Native"},
                "ChatGPT": {"Status": "Yes", "Region": "US", "Type": "Native"},
                "Reddit": {"Status": "Block"},
                "AmazonPrimeVideo": {"Status": "Block"},
                "TikTok": {"Status": "Failed"},
            },
        }
        seen = []

        def execute(args, **kwargs):
            self.assertNotIn("BLACKWHITE_TOKEN", kwargs["env"])
            seen.append(args)
            if args[0] == "curl":
                path = Path(args[args.index("-o") + 1])
                path.write_bytes({"region.sh": region_payload, "mihomo-ip.sh": mihomo_fixture(), "ip.sh": IP_ENTRY_FIXTURE}[path.name])
                return 0, "", ""
            self.assertEqual(kwargs["input_text"], "")
            self.assertEqual(Path(args[1]).parent, Path(kwargs["cwd"]))
            if args[1].endswith("region.sh"):
                self.assertEqual(args[2:], ["-E", "-M", "6", "-S", "force6"])
                script = Path(args[1]).read_text()
                self.assertIn("Global_UnlockTest 6", script)
                self.assertIn("AI_UnlockTest 6", script)
                self.assertNotIn("RunScript", script)
                return 124, "\x1b[32mNetflix: Yes (Region: US)\x1b[0m\nYouTube Premium: Yes\nChatGPT: No\n" \
                    "Amazon Prime Video: Unsupported\nTikTok: IPv6 Not Support\nDisney+: Yes (Region: US)", ""
            script = Path(args[1]).read_text()
            self.assertNotIn("check_dnsbl", script)
            if args[1].endswith("mihomo-ip.sh"):
                self.assertEqual(args[2], "6")
                self.assertNotIn("check_mail", script)
                self.assertIn('MediaUnlockTest_InstagramAudio "$blackwhite_family"', script)
                self.assertIn('MediaUnlockTest_Meta "$blackwhite_family"', script)
                if args[3] == "social":
                    return 0, "Meta\tYes\t[JP]\tNative\nInstagramAudio\tYes\t[JP]\tNative\nSpotify\tYes\t[JP]\tViaDNS\n", ""
                self.assertEqual(args[3], "media")
                return 0, "".join("\t".join([key, item["Status"], item.get("Region", ""), item.get("Type", "")]) + "\n"
                                   for key, item in report["Media"].items()), ""
            self.assertEqual(args[2:6], ["-6", "-n", "-p", "-E"])
            self.assertNotIn("OpenAITest $2", script)
            self.assertIn("blackwhite_provider_json", script)
            self.assertIn("for timeout in 10 5", script)
            self.assertIn('local tmpcurlarg="-$1 $CurlARG"', script)
            self.assertIn("db_dbip $2", script)
            self.assertIn("maxmind[regcountrycode]", script)
            self.assertNotIn("ipinfo[regcountrycode]", script)
            Path(args[-1]).write_text(json.dumps(report))
            return 1, "", ""

        with patch.object(native, "home_diagnostics_supported", return_value=True), patch.object(native, "execute", side_effect=execute), \
                patch.object(native, "probe_service", return_value={"status": "failed"}) as probes, \
                patch.object(native, "MIHOMO_SCRIPT", (native.MIHOMO_SCRIPT[0], hashlib.sha256(mihomo_fixture()).hexdigest())), \
                patch.object(native, "MEDIA_SCRIPT", (native.MEDIA_SCRIPT[0], region_digest)), \
                patch.object(native, "IP_SCRIPT", (native.IP_SCRIPT[0], ip_digest)):
            ip = native.measure({"operation": "ip-quality", "options": {"family": "6"}})
            unlock = native.measure({"operation": "media-unlock", "options": {"family": "6"}})
        self.assertEqual(len(seen), 7)
        self.assertCountEqual([(call.args[0], call.args[1]) for call in probes.call_args_list],
                              [(name, "6") for name in native.DIRECT_SERVICES])
        self.assertEqual(ip["ipLocation"], {"used": "US", "registered": "GB"})
        self.assertEqual(ip["providers"]["IP2Location"], {"usage": "hosting", "score": "3"})
        self.assertEqual(ip["providers"]["ipapi"], {"company": "line-isp", "score": "3.52%"})
        self.assertEqual(ip["providers"]["AbuseIPDB"], {"usage": "mobile-isp", "score": "0"})
        self.assertEqual(ip["riskScores"], {"IP2Location": "3", "Scamalytics": "63", "ipapi": "3.52%", "AbuseIPDB": "0"})
        self.assertNotIn("192.0.2.13", json.dumps(ip))
        self.assertEqual(unlock["services"], {
            "Claude": {"status": "failed"}, "MetaAI": {"status": "failed"}, "Gemini": {"status": "failed"},
            "Meta": {"status": "unlocked", "mode": "native", "region": "JP"},
            "InstagramAudio": {"status": "unlocked", "mode": "native", "region": "JP"},
            "Spotify": {"status": "unlocked", "mode": "dns", "region": "JP"},
            "TikTok": {"status": "unsupported"},
            "DisneyPlus": {"status": "unlocked", "region": "US"},
            "Netflix": {"status": "unlocked", "mode": "dns", "region": "US"},
            "Youtube": {"status": "unlocked", "mode": "native", "region": "US"},
            "ChatGPT": {"status": "unlocked", "mode": "native", "region": "US"},
            "AmazonPrimeVideo": {"status": "blocked"},
            "Reddit": {"status": "blocked"},
        })
        self.assertEqual(unlock["mediaEvidence"]["ChatGPT"]["regionRestriction"], {"status": "unknown"})
        self.assertEqual(unlock["mediaEvidence"]["TikTok"]["mihomoQuality"], {"status": "failed"})
        self.assertEqual(unlock["state"], "partial")
        self.assertIn("两套脚本判定不同", unlock["diagnostic"])
        self.assertIn("缺少地区或方式：DisneyPlus", unlock["diagnostic"])

    def test_ip_country_fields_are_independent_and_lite_does_not_guess_registration(self):
        info = {"used": "usa", "registered": "HK", "coordinates": "private"}
        result = native.ip_result({"Head": {"Mode": "lite"}, "Info": info}, "")
        self.assertEqual(result["ipLocation"], {"used": "US"})
        self.assertEqual(result["state"], "partial")
        self.assertNotIn("private", json.dumps(result))
        self.assertNotIn("ipLocation", native.ip_result({"Info": {"used": "ZZ", "registered": "null"}}, ""))
        self.assertEqual(native.country_code("NO"), "NO")
        self.assertIsNone(native.country_code("No"))

    def test_ai_service_evidence(self):
        signal = native.service_signal
        for name in native.DIRECT_SERVICES:
            for http, page, status, rule in (
                    (0, "", "failed", "network"), (429, "", "rate-limited", "rate-limit"),
                    (503, "", "unavailable", "server-error"), (403, "Forbidden", "denied", "forbidden"),
                    (200, "<title>Just a moment...</title>", "challenge", "challenge-title"),
                    (200, "", "unknown", "no-signal"), (451, "", "restricted", "http-451")):
                with self.subTest(name=name, http=http):
                    self.assertEqual(signal(name, http, page),
                                     {"status": status, "rule": rule, **({"httpStatus": http} if http else {})})
        self.assertEqual(signal("Claude", 302, "", "https://www.anthropic.com/app-unavailable-in-region"),
                         {"status": "restricted", "rule": "geo-redirect", "httpStatus": 302})
        self.assertEqual(signal("Claude", 302, "", "https://example.org/unavailable")["status"], "unknown")
        login = "<title>Claude</title>Continue with Google<script src='/cdn-cgi/challenge-platform/xx'></script>"
        self.assertEqual(signal("Claude", 200, login)["status"], "reachable")
        self.assertEqual(signal("Claude", 200, login, signal="cf-header")["status"], "challenge")
        app = 'KadabraRootContainer "ipCountry":"CA" function executeChallenge() {}'
        self.assertEqual(signal("MetaAI", 200, app),
                         {"status": "reachable", "region": "CA", "regionSource": "page", "httpStatus": 200, "rule": "meta-app"})
        self.assertEqual(signal("MetaAI", 403, "AbraGeoBlockedErrorRoot")["status"], "restricted")
        self.assertEqual(signal("MetaAI", 403, "executeChallenge()")["status"], "challenge")
        self.assertEqual(signal("MetaAI", 403, "function executeChallenge() {}")["status"], "denied")
        self.assertEqual(signal("MetaAI", 403, "function  executeChallenge () {}")["status"], "denied")
        self.assertEqual(signal("MetaAI", 200, "Meta Facebook WhatsApp")["status"], "unknown")
        self.assertEqual(signal("Gemini", 200, r'BardChatUi \"45631641\":true ,2,1,200,\"USA\"'),
                         {"status": "unlocked", "region": "US", "regionSource": "page", "httpStatus": 200, "rule": "gemini-on"})
        self.assertEqual(signal("Gemini", 200, 'BardChatUi [45631641,null,false],2,1,200,"HKG"')["status"], "blocked")
        self.assertEqual(signal("Gemini", 200, ',2,1,200,"DEU"')["status"], "region")
        self.assertEqual(signal("Gemini", 200, 'BardChatUi "45631641":true [45631641,null,false]')["rule"], "gemini-conflict")

    def test_ai_region_policy_and_endpoint_status_are_independent(self):
        self.assertLessEqual(native.CLAUDE_REGIONS | native.CLAUDE_TERRITORIES | native.GEMINI_REGIONS, native.COUNTRY_CODES)
        self.assertIsNone(native.web_policy("Claude", "ZZ"))
        self.assertIsNone(native.web_policy("MetaAI", "US"))
        for name, region, raw, policy, status in (
                ("Claude", "US", "challenge", "supported", "region-supported"),
                ("Claude", "PR", "unknown", "supported", "region-supported"),
                ("Claude", "US", "reachable", "supported", "reachable"),
                ("Claude", "US", "restricted", "supported", "restricted"),
                ("Claude", "US", "denied", "supported", "denied"),
                ("Claude", "US", "rate-limited", "supported", "rate-limited"),
                ("Claude", "US", "unavailable", "supported", "unavailable"),
                ("Claude", "UA", "challenge", "subregion", "conditional"),
                ("Claude", "HK", "challenge", "unlisted", "restricted"),
                ("Claude", "CN", "reachable", "unlisted", "restricted"),
                ("Gemini", "CN", "unlocked", "workspace", "conditional"),
                ("Gemini", "HK", "unlocked", "supported", "unlocked"),
                ("Gemini", "MO", "unlocked", "supported", "unlocked"),
                ("Gemini", "US", "blocked", "supported", "blocked")):
            with self.subTest(name=name, region=region, raw=raw):
                row, check = native.ai_verdict(name, {"status": raw, "region": region}, None, [])
                self.assertEqual(row, {"status": status, "region": region})
                self.assertEqual(check, {"status": raw, "region": region, "policy": policy, "policyDate": native.AI_POLICY_DATE})
        direct = {"Gemini": native.service_signal("Gemini", 200, 'BardChatUi "45631641":true ,2,1,200,"HKG"')}
        result = native.media_result({}, "Google Gemini Location: USA", [], direct)
        self.assertEqual(result["services"]["Gemini"], {"status": "unlocked", "region": "HK"})
        self.assertEqual(result["mediaEvidence"]["Gemini"]["regionRestriction"]["region"], "US")
        self.assertIn("地区不一致", result["diagnostic"])
        failed = native.media_result({}, "", [], {"Claude": {"status": "failed", "rule": "timeout"}})
        self.assertEqual(failed["state"], "failed")
        self.assertEqual(failed["mediaEvidence"]["Claude"]["service"]["rule"], "timeout")

    def test_final_headers_and_curl_errors_do_not_leak_private_fields(self):
        with tempfile.TemporaryDirectory() as root, patch.object(native, "execute") as run:
            for early, final, status in (("cf-mitigated: challenge", "", "denied"), ("", "Cf-Mitigated: challenge", "challenge")):
                meta = f"HTTP/2 103\n{early}\n\nHTTP/2 403\nSet-Cookie: secret\n{final}\n\n\n403\n\n192.0.2.5"
                run.return_value = (0, meta, "")
                row = native.probe_service("MetaAI", "4", {}, root, None)
                self.assertEqual(row["status"], status)
                self.assertNotIn("secret", json.dumps(row))
                self.assertNotIn("192.0.2.5", json.dumps(row))
            for code, rule in ((6, "dns-error"), (28, "timeout"), (63, "oversize"), (7, "network")):
                run.return_value = (code, "", "secret")
                self.assertEqual(native.probe_service("Gemini", "6", {}, root, None), {"status": "failed", "rule": rule})

    def test_social_evidence_never_fills_in_unrelated_ai_or_music_permissions(self):
        report = {"Media": {"Meta": {"Status": r"\033[42m Yes \033[0m", "Region": "[JP]", "Type": "Native"},
                            "InstagramAudio": {"Status": "Failed", "Region": "[US]"},
                            "Spotify": {"Status": "Block", "Region": "[CN]"},
                            "TikTok": {"Status": "v4Only"}, "Reddit": {"Status": "Limited"}}}
        results = native.media_result(report, "", [], {"MetaAI": {"status": "challenge"}})
        rows = results["services"]
        self.assertEqual(rows["Meta"], {"status": "unlocked", "region": "JP", "mode": "native"})
        self.assertEqual(rows["MetaAI"], {"status": "challenge"})
        self.assertEqual(rows["InstagramAudio"], {"status": "region", "region": "US"})
        self.assertEqual(results["mediaEvidence"]["InstagramAudio"]["mihomoQuality"]["status"], "failed")
        self.assertIn("静音标记", results["diagnostic"])
        self.assertEqual(rows["Spotify"], {"status": "blocked", "region": "CN"})
        self.assertEqual(rows["TikTok"]["status"], "unsupported")
        self.assertEqual(rows["Reddit"]["status"], "partial")

    def test_claude_trace_is_not_proof_of_unlock_and_never_crosses_families(self):
        for family, expected in (("4", {"status": "region-supported", "region": "US"}), ("6", {"status": "challenge"})):
            with patch.object(native, "service_request", side_effect=[
                    (403, "<title>Just a moment...</title>", "", "8.8.8.8", "cf-header"),
                    (200, "h=claude.ai\nip=192.0.2.1\nloc=US\n", "", "8.8.8.8", "")]) as request:
                row = native.probe_service("Claude", family, {}, None, None)
                self.assertEqual(request.call_args.args[:2], ("https://claude.ai/cdn-cgi/trace", family))
                self.assertEqual(row["status"], "challenge")
                result = native.media_result({}, "", [], {"Claude": row})
                self.assertEqual(result["services"]["Claude"], expected)
                self.assertEqual(result["mediaEvidence"]["Claude"]["service"]["status"], "challenge")
                self.assertNotIn("192.0.2.1", json.dumps(result))

    def test_pinned_social_shell_handles_unsupported_tls_without_retrying_an_http_error(self):
        with tempfile.TemporaryDirectory() as root:
            script = Path(root) / "mihomo-ip.sh"
            script.write_bytes(mihomo_fixture())
            self.assertTrue(native.select_mihomo_checks(script))
            code = script.read_text().split('case "$2" in')[0]
            mock = r"""
function command() {
  echo "$*"
  if [[ "$*" == *--tlsv1.3* ]]; then return "$rc_test"; fi
}
rc_test=4
curl --tlsv1.3 https://example.invalid
rc_test=22
curl --tlsv1.3 https://example.invalid
"""
            run = subprocess.run(["bash", "-s", "--", "6"], text=True, input=code + mock,
                                 capture_output=True, timeout=5)
            self.assertEqual(run.returncode, 22)
            self.assertEqual(len(run.stdout.splitlines()), 3)
            self.assertEqual(run.stdout.count("--tlsv1.2"), 1)
            self.assertEqual(run.stdout.count("-6 --proto =https"), 3)

    def test_service_network_family_and_mode(self):
        def execute(args, **kwargs):
            if args[0] == "dig":
                self.assertEqual(args[-1], "AAAA")
                return 0, "status: NXDOMAIN", ""
            self.assertEqual(args[:3], ["curl", "-q", "-6"])
            self.assertNotIn("-L", args)
            Path(args[args.index("-o") + 1]).write_text('KadabraRootContainer "ipCountry":"DE"')
            return 0, "HTTP/2 200\n\n\n200\n\n" + peer, ""
        with tempfile.TemporaryDirectory() as root, patch.object(native, "execute", side_effect=execute):
            peer = "2001:4860:4860::8888"
            self.assertEqual(native.probe_service("MetaAI", "6", {}, root, None),
                             {"status": "reachable", "region": "DE", "mode": "native", "httpStatus": 200,
                              "regionSource": "page", "rule": "meta-app"})
            peer = "8.8.8.8"
            self.assertEqual(native.probe_service("MetaAI", "6", {}, root, None), {"status": "failed", "rule": "family"})
        with patch.object(native, "execute", side_effect=OSError()):
            self.assertIsNone(native.service_mode("MetaAI", "4", "8.8.8.8", {}))

    def test_region_hint_never_implies_unlock_or_overrides_service(self):
        direct = {"Claude": {"status": "unknown"}, "Gemini": {"status": "failed"}}
        report = {"Media": {"Spotify": {"Status": "Block", "Region": "CN"}}}
        result = native.media_result(report, "Claude: No\nGoogle Gemini Location: USA\nSpotify Region: HK", [], direct)
        self.assertEqual(result["services"], {"Claude": {"status": "unknown"}, "Gemini": {"status": "failed", "region": "US"},
                                             "Spotify": {"status": "blocked", "region": "CN"}})
        self.assertEqual(result["mediaEvidence"]["Gemini"]["service"]["regionSource"], "region-restriction")
        self.assertEqual(result["mediaEvidence"]["Gemini"]["service"]["status"], "failed")
        self.assertIn("地区不一致", result["diagnostic"])
        self.assertEqual(result["state"], "partial")

    def test_source_vocabulary_and_missing_media_results(self):
        report = {"Media": {
            "Netflix": {"Status": "NF.Only", "Region": "US", "Type": "ViaDNS"},
            "ChatGPT": {"Status": "APPOnly", "Type": "Native"},
            "DisneyPlus": {"Status": "Pending"}, "TikTok": {"Status": "IDC"},
            "Youtube": {"Status": "NoPrem."}, "Reddit": {"Status": "Failed"},
        }}
        result = native.media_result(report, "ChatGPT: No (Blocked)", [])
        self.assertEqual(result["services"]["Netflix"], {"status": "partial", "region": "US", "mode": "dns"})
        self.assertEqual(result["services"]["ChatGPT"], {"status": "partial", "mode": "native"})
        self.assertEqual(result["services"]["DisneyPlus"], {"status": "partial"})
        self.assertEqual(result["services"]["TikTok"], {"status": "partial"})
        self.assertEqual(result["services"]["Youtube"], {"status": "blocked"})
        self.assertNotIn("Reddit", result["services"])
        self.assertEqual(result["mediaEvidence"]["Reddit"]["mihomoQuality"]["status"], "failed")
        self.assertEqual(native.media_result({}, "ChatGPT: No", [])["state"], "failed")

    def test_youtube_china_preserves_region_and_blocked_status(self):
        colored_cn = "\x1b31mCN\x1b32m"
        primary = {"Youtube": {"Status": "China", "Region": colored_cn}}
        blocked_cn = {"status": "blocked", "region": "CN"}
        rows, evidence = native.media_rows("", primary)
        self.assertEqual(rows["Youtube"], blocked_cn)
        self.assertEqual(evidence["Youtube"]["mihomoQuality"], blocked_cn)

        output = "YouTube Premium: No (Region: CN)\n"
        for status, region, expected in (
            ("NoPrem.", "", blocked_cn),
            ("No", "HK", {"status": "blocked", "region": "HK"}),
            ("Yes", "HK", {"status": "unlocked", "region": "HK"}),
        ):
            rows, _ = native.media_rows(output, {"Youtube": {"Status": status, "Region": region}})
            self.assertEqual(rows["Youtube"], expected)
        rows, _ = native.media_rows("", {"Youtube": {"Status": "NoPrem."}})
        self.assertEqual(rows["Youtube"], {"status": "blocked"})

    def test_lite_partial_and_abuseipdb_placeholder(self):
        result = native.ip_result({"Head": {"Mode": "lite"}, "Score": {"DBIP": 0},
                                   "Type": {"Usage": {"IPinfo": "ISP", "AbuseIPDB": "Other"}}}, "")
        self.assertEqual(result["state"], "partial")
        self.assertEqual(result["dbIpScore"], "0")
        self.assertEqual(result["ipMode"], "lite")
        self.assertNotIn("AbuseIPDB", result["providers"])
        self.assertIn("Lite", result["diagnostic"])

    def test_modified_download_is_never_executed(self):
        def execute(args, **_kwargs):
            self.assertEqual(args[0], "curl")
            Path(args[args.index("-o") + 1]).write_bytes(b"modified content")
            return 0, "", ""

        with patch.object(native, "home_diagnostics_supported", return_value=True), patch.object(native, "execute", side_effect=execute) as run:
            result = native.home_diagnostics("ip-quality", "4")
        run.assert_called_once()
        self.assertEqual(result["state"], "failed")

        with tempfile.TemporaryDirectory() as root, patch.object(native, "execute", side_effect=execute) as run:
            report, issue = native.run_mihomo_checks(Path(root), "4", {})
        run.assert_called_once()
        self.assertEqual(report, {})
        self.assertIn("校验失败", issue)

    def test_slow_media_group_preserves_valid_results_and_cannot_replace_social_rows(self):
        def execute(args, **_kwargs):
            if args[0] == "curl":
                Path(args[args.index("-o") + 1]).write_bytes(mihomo_fixture())
                return 0, "", ""
            if args[-1] == "media":
                return 124, "Netflix\tYes\t[US]\tViaDNS\nMeta\tBlock\t\t\nDisneyPlus\t", ""
            return 0, "Meta\tYes\t[JP]\tNative\nInstagramAudio\tYes\t[JP]\tNative\nSpotify\tYes\t[JP]\tNative\n", ""

        with tempfile.TemporaryDirectory() as root, patch.object(native, "execute", side_effect=execute), \
                patch.object(native, "MIHOMO_SCRIPT", (native.MIHOMO_SCRIPT[0], hashlib.sha256(mihomo_fixture()).hexdigest())):
            report, issue = native.run_mihomo_checks(Path(root), "4", {})
        self.assertIn("media 超时", issue)
        self.assertNotIn("social", issue)
        rows, _ = native.media_rows("", report["Media"])
        self.assertEqual(rows["Netflix"], {"status": "unlocked", "region": "US", "mode": "dns"})
        self.assertEqual(rows["Meta"], {"status": "unlocked", "region": "JP", "mode": "native"})
        self.assertNotIn("DisneyPlus", rows)
