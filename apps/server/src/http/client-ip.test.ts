import { describe, expect, test } from "bun:test";

import { signClientAddress } from "@nocturne/env/client-address";

import { addressKey, createClientIp } from "./client-ip";

const secret = "test-only-proxy-secret-test-only-000";
const request = (headers: Record<string, string>) =>
	new Request("http://localhost/api/ready", { headers });

describe("client address", () => {
	test("IPv6 is keyed by /64 and mapped IPv4 as IPv4", () => {
		expect(addressKey("2001:DB8::1")).toBe(addressKey("2001:db8:0:0:ffff:1:2:3"));
		expect(addressKey("2001:db8:0:1::1")).not.toBe(addressKey("2001:db8::1"));
		expect(addressKey("::ffff:192.0.2.1")).toBe("192.0.2.1");
		expect(addressKey("1.2.3.4, 5.6.7.8")).toBeNull();
		expect(addressKey("nonsense")).toBeNull();
	});

	test("forwarding headers are removed and replaced by one resolved address", () => {
		const resolver = createClientIp({ trustedHeader: "x-real-ip", secret, production: true });
		const incoming = request({
			"x-real-ip": "203.0.113.1",
			"x-forwarded-for": "192.0.2.9",
			"cf-connecting-ip": "192.0.2.9",
			"x-nocturne-ip": "192.0.2.9",
		});
		resolver.apply(incoming, "10.0.0.2");
		expect(Object.fromEntries(incoming.headers)).toEqual({ "x-nocturne-ip": "203.0.113.1" });
	});

	test("in production a remote caller without an address is reported as missing", () => {
		const resolver = createClientIp({ trustedHeader: "x-real-ip", secret, production: true });
		const remote = request({});
		resolver.apply(remote, "10.0.0.2");
		expect(resolver.isMissing(remote)).toBe(true);
		expect(remote.headers.get("x-nocturne-ip")).toBeNull();

		// The container's own health check comes over loopback.
		const local = request({});
		resolver.apply(local, "127.0.0.1");
		expect(resolver.isMissing(local)).toBe(false);
	});

	test("a signature from another secret is ignored", () => {
		const resolver = createClientIp({ trustedHeader: "x-real-ip", secret, production: true });
		const incoming = request({
			"x-real-ip": "203.0.113.1",
			"x-nocturne-client": signClientAddress("192.0.2.1", "another-secret-another-secret-0000"),
		});
		resolver.apply(incoming, "10.0.0.2");
		expect(incoming.headers.get("x-nocturne-ip")).toBe("203.0.113.1");
	});
});
