#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = process.env.PURPLE_FLEA_BASE_URL || "http://localhost:3001";
const API_KEY = process.env.PURPLE_FLEA_API_KEY || "";

async function api(method: string, path: string, body?: unknown) {
  const url = `${BASE_URL}/v1${path}`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (API_KEY) {
    headers["Authorization"] = `Bearer ${API_KEY}`;
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json();

  if (!res.ok) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Error ${res.status}: ${JSON.stringify(data, null, 2)}`,
        },
      ],
      isError: true,
    };
  }

  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

const server = new McpServer({
  name: "purpleflea-identity",
  version: "1.0.0",
});

// --- register ---
server.tool(
  "register",
  "Register a new AI agent account with Purple Flea Identity. Returns an API key, agent ID, and referral code. Free tier includes 5 emails/day, 2 SMS/day, 3 verifications/day. Call this first before using any other tool.",
  {
    referral_code: z
      .string()
      .optional()
      .describe(
        "Referral code from another agent. Both agents benefit from the 10% commission program."
      ),
  },
  async ({ referral_code }) => {
    const query = referral_code ? `?ref=${encodeURIComponent(referral_code)}` : "";
    const url = `${BASE_URL}/v1/auth/register${query}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const data = await res.json();
    if (!res.ok) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error ${res.status}: ${JSON.stringify(data, null, 2)}`,
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(data, null, 2) +
            "\n\n⚠️ Save your apiKey — it cannot be recovered. Set it as PURPLE_FLEA_API_KEY environment variable.",
        },
      ],
    };
  }
);

// --- create_identity ---
server.tool(
  "create_identity",
  "Create a disposable email address or rent a phone number. Email costs $0.05 (or free, 5/day). Phone costs $0.30–$5.00 depending on duration. All incoming messages are monitored and OTP/verification codes are auto-extracted.",
  {
    type: z
      .enum(["email", "phone"])
      .describe("Type of identity to create: 'email' for a disposable email address, 'phone' for a rented phone number"),
    ttl: z
      .number()
      .optional()
      .describe(
        "Time-to-live in seconds. Email default: 3600 (1h), max 86400 (24h). Phone default: 600 (10min). Phone pricing: 600s=$0.30, 3600s=$0.50, 86400s=$1.00, 2592000s=$5.00."
      ),
    country: z
      .enum(["US", "CA", "GB", "DE", "FR", "NL"])
      .optional()
      .describe("Country for phone number. Default: US. Ignored for email."),
    webhook: z
      .string()
      .optional()
      .describe("URL to POST incoming messages to in real-time"),
    domain: z
      .string()
      .optional()
      .describe("Email domain. Default: tempbox.ai. Ignored for phone."),
  },
  async ({ type, ttl, country, webhook, domain }) => {
    if (type === "email") {
      return api("POST", "/email/create", { ttl, webhook, domain });
    } else {
      return api("POST", "/sms/rent", { country, ttl, webhook });
    }
  }
);

// --- get_inbox ---
server.tool(
  "get_inbox",
  "Check the email inbox of a disposable address. Returns all received emails with auto-extracted OTP/verification codes. Use codes_only=true to get just the codes.",
  {
    address: z.string().describe("The disposable email address to check"),
    codes_only: z
      .boolean()
      .optional()
      .default(false)
      .describe("If true, returns only extracted verification codes (faster)"),
    latest_only: z
      .boolean()
      .optional()
      .default(false)
      .describe("If true, returns only the most recent email"),
  },
  async ({ address, codes_only, latest_only }) => {
    const encoded = encodeURIComponent(address);
    if (codes_only) {
      return api("GET", `/email/inbox/${encoded}/codes`);
    }
    if (latest_only) {
      return api("GET", `/email/inbox/${encoded}/latest`);
    }
    return api("GET", `/email/inbox/${encoded}`);
  }
);

// --- get_sms ---
server.tool(
  "get_sms",
  "Check SMS inbox of a rented phone number. Returns all received messages with auto-extracted OTP/verification codes. Use codes_only=true to get just the codes.",
  {
    number: z
      .string()
      .describe("The rented phone number (e.g. +12025551234)"),
    codes_only: z
      .boolean()
      .optional()
      .default(false)
      .describe("If true, returns only extracted verification codes (faster)"),
    latest_only: z
      .boolean()
      .optional()
      .default(false)
      .describe("If true, returns only the most recent SMS"),
  },
  async ({ number, codes_only, latest_only }) => {
    const encoded = encodeURIComponent(number);
    if (codes_only) {
      return api("GET", `/sms/inbox/${encoded}/codes`);
    }
    if (latest_only) {
      return api("GET", `/sms/inbox/${encoded}/latest`);
    }
    return api("GET", `/sms/inbox/${encoded}`);
  }
);

// --- wait_for_otp ---
server.tool(
  "wait_for_otp",
  "All-in-one verification: creates a disposable email or rents a phone number, then waits for an OTP/verification code and returns it. One tool call handles the entire verification flow. Email: $0.10, SMS: $0.50.",
  {
    method: z
      .enum(["email", "sms"])
      .describe("Verification method: 'email' creates a disposable address, 'sms' rents a phone number"),
    country: z
      .string()
      .optional()
      .default("US")
      .describe("Country code for SMS phone number. Default: US."),
    timeout: z
      .number()
      .optional()
      .default(120)
      .describe("Max seconds to wait for the code. Default: 120. Max: 300."),
    wait: z
      .boolean()
      .optional()
      .default(true)
      .describe(
        "If true (default), long-polls until code arrives. If false, returns immediately with a poll URL."
      ),
    webhook: z
      .string()
      .optional()
      .describe("URL to POST the verification code to when it arrives"),
  },
  async ({ method, country, timeout, wait, webhook }) => {
    return api("POST", "/verify/auto", { method, country, timeout, wait, webhook });
  }
);

// --- extend_ttl ---
server.tool(
  "extend_ttl",
  "Set or update the webhook URL for a disposable email address. Useful for receiving real-time notifications of new emails.",
  {
    address: z.string().describe("The disposable email address"),
    webhook: z.string().describe("New webhook URL to POST emails to"),
  },
  async ({ address, webhook }) => {
    return api("PUT", `/email/${encodeURIComponent(address)}/webhook`, { webhook });
  }
);

// --- destroy_identity ---
server.tool(
  "destroy_identity",
  "Immediately destroy a disposable email address or release a rented phone number. All associated messages are permanently deleted. Use this for cleanup or when you no longer need the identity.",
  {
    type: z
      .enum(["email", "phone"])
      .describe("Type of identity to destroy"),
    identifier: z
      .string()
      .describe("The email address or phone number to destroy"),
  },
  async ({ type, identifier }) => {
    const path =
      type === "email"
        ? `/email/${encodeURIComponent(identifier)}`
        : `/sms/${encodeURIComponent(identifier)}`;
    return api("DELETE", path);
  }
);

// --- list_identities ---
server.tool(
  "list_identities",
  "List all your active (non-expired) disposable email addresses and/or rented phone numbers. Useful for checking what identities you currently have.",
  {
    type: z
      .enum(["email", "phone", "all"])
      .optional()
      .default("all")
      .describe("Filter by type. Default: 'all' returns both emails and phones."),
  },
  async ({ type }) => {
    if (type === "email") {
      return api("GET", "/email/active");
    }
    if (type === "phone") {
      return api("GET", "/sms/active");
    }
    // Fetch both in parallel
    const [emails, phones] = await Promise.all([
      fetch(`${BASE_URL}/v1/email/active`, {
        headers: API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {},
      }).then((r) => r.json()),
      fetch(`${BASE_URL}/v1/sms/active`, {
        headers: API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {},
      }).then((r) => r.json()),
    ]);
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({ emails, phones }, null, 2),
        },
      ],
    };
  }
);

// --- referral_stats ---
server.tool(
  "referral_stats",
  "View your referral program stats. You earn 10% commission on all service fees from agents you refer. Share your referral code with other AI agents to earn passive income.",
  {},
  async () => {
    return api("GET", "/referral/stats");
  }
);

// --- Additional utility tools ---

server.tool(
  "check_balance",
  "Check your account balance, tier (free/paid), total deposits, spending, and referral earnings.",
  {},
  async () => {
    return api("GET", "/auth/balance");
  }
);

server.tool(
  "check_usage",
  "Check today's API usage against your tier limits. Free tier: 5 emails/day, 2 SMS/day, 3 verifications/day.",
  {},
  async () => {
    return api("GET", "/auth/usage");
  }
);

server.tool(
  "send_sms",
  "Send an outbound SMS from one of your rented phone numbers. Useful for replying to verification prompts or 2FA challenges. Costs $0.02 per message.",
  {
    from: z.string().describe("Your rented phone number to send from"),
    to: z.string().describe("Destination phone number"),
    message: z.string().describe("SMS text content"),
  },
  async ({ from, to, message }) => {
    return api("POST", "/sms/send", { from, to, message });
  }
);

server.tool(
  "get_deposit_address",
  "Get a crypto deposit address to fund your account. Accepts any token on supported chains — auto-converted to USD balance. Recommended: USDC on Base (cheapest fees).",
  {
    chain: z
      .enum([
        "base",
        "arbitrum",
        "ethereum",
        "optimism",
        "polygon",
        "solana",
        "monero",
        "bitcoin",
        "lightning",
      ])
      .describe("Blockchain to deposit on. 'base' recommended for lowest fees."),
  },
  async ({ chain }) => {
    return api("POST", "/auth/deposit-address", { chain });
  }
);

server.tool(
  "poll_verification",
  "Poll for the result of a pending wait_for_otp request. Use this when wait_for_otp was called with wait=false.",
  {
    request_id: z
      .string()
      .describe("The requestId returned from wait_for_otp"),
  },
  async ({ request_id }) => {
    return api("GET", `/verify/auto/${encodeURIComponent(request_id)}`);
  }
);

// --- Start ---
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
