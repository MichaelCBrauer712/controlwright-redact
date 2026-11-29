# Masking gateway for Claude desktop

The gateway lets Claude read from a system your firm already uses, such as a portfolio system or a CRM, while the client's names and numbers are replaced with tokens on this computer before Claude sees any of it. It is a small program that Claude desktop starts and talks to. It is installed as an extension file (`controlwright-gateway-<version>.mcpb`).

```
Claude desktop  <--tokens only-->  Gateway (this computer)  <--read only requests-->  Your system
                                        |
                                        +-- real values stay here: token map, saved documents, audit log
```

## What Claude can and cannot do through it

* It can read what the configuration allows, one request at a time, with the system's credential never shown to it.
* It sees tokens such as `[NAME_1]`, `[ACCOUNT_2]` and `[SSN_1]` where names, numbers, emails, phone numbers, dates of birth and addresses were. Advisor notes and memo lines are read by the full detection engine, so a name or number typed into a free text note is masked too.
* To ask about an account it passes the token. The gateway swaps in the real number on this computer for the request. A real number typed in its place is refused, and so is a token of the wrong type or one this session never issued.
* To give you a finished document with real names, it calls the save tool with its text. The gateway puts the real values back and writes the file into your output folder. The real values are never returned to Claude.
* It cannot write to the system. The gateway sends GET requests only. The configuration format has no way to name any other method.

## What the gateway checks on every answer

1. Fields named by a rule are handled as the rule says (keep, drop, scan, or a type such as NAME or ACCOUNT).
2. Fields with no rule are classified from their names ("ssn", "dateOfBirth", "accountNumber", "registration"), using the same header rules the spreadsheet masker uses.
3. Text fields are read by the full detection engine, using the names it learned from the other fields of the same answer, your client list, the name model and the pattern detectors.
4. Fail closed checks run on the finished answer. If the real value behind any issued token is still in it, or it still holds a Social Security number, an employer ID or a card number, the whole answer is withheld and Claude is told only that it was withheld. Email addresses and phone numbers that survive masking are reported as a warning in the answer.

## Writing a configuration

A configuration is one JSON file. It is checked as untrusted input when the gateway starts.

```json
{
  "version": 1,
  "allowlist": ["Dana Whitaker", "Whitaker Wealth Partners"],
  "profiles": ["advisor"],
  "systems": [
    {
      "id": "portfolio",
      "title": "Portfolio system",
      "baseUrl": "https://api.example.com/v2",
      "auth": { "type": "bearer" },
      "defaultMode": "scan",
      "fields": [
        { "path": "advisor", "mode": "keep" },
        { "path": "householdId", "mode": "keep" },
        { "path": "internalNotes", "mode": "drop" }
      ],
      "operations": [
        { "id": "list_households", "description": "Lists households with their value.", "path": "/households", "params": [], "resultPath": "data" },
        {
          "id": "get_holdings",
          "description": "Holdings in one account.",
          "path": "/accounts/{accountNumber}/holdings",
          "params": [{ "name": "accountNumber", "description": "The account.", "type": "string", "in": "path", "handle": "ACCOUNT" }]
        }
      ]
    }
  ]
}
```

| Part | Meaning |
| --- | --- |
| `systems[].id` | Lower case letters, digits and underscores. Tool names are `<system id>_<operation id>`. |
| `baseUrl` | Must start with `https://`. Plain `http://` is only accepted for this computer (`localhost`, `127.0.0.1`). No user name, password or query. |
| `auth` | `none`, `bearer`, or `{ "type": "header", "header": "X-Api-Key" }`. The key itself is a setting of the extension, never part of this file. |
| `operations[].path` | A path under `baseUrl`. `{name}` marks where a path parameter goes. |
| `params[].in` | `path` or `query`. |
| `params[].handle` | An entity type such as `ACCOUNT` or `CLIENTID`. The parameter then takes a token from an earlier answer. |
| `resultPath` | For systems that wrap the data, the dotted path of the part to return. |
| `fields[].path` | A key name (`ssn`) matches at any depth. A dotted path (`accounts.owner`) matches that path. `*` stands for one key and `**` for any number. Arrays are not counted. Operation rules are tried before system rules. |
| `fields[].mode` | `keep`, `drop`, `scan`, or an entity type: NAME, TRUST, ACCOUNT, CLIENTID, SSN, EIN, EMAIL, PHONE, DOB, ADDRESS and the others the engine knows. |
| `defaultMode` | What happens to a text field no rule and no field name covers. `scan` (the default) runs full detection on it. `keep` and `drop` are allowed and `keep` produces a warning at start up. |
| `allowlist` | Phrases never masked as names, such as the firm and its staff. |
| `profiles` | Industry rule sets to switch on (advisor, cpa, insurance, legal, healthcare, brokerdealer, devops, mortgage, hr, crm). |

Strings that are short, hold no run of six or more digits, no at sign and nothing shaped like an SSN are kept automatically when nothing says otherwise, which is how labels such as "Roth IRA" and "Fidelity" pass through. Everything else without a rule is scanned.

## Settings in Claude desktop

| Setting | Use |
| --- | --- |
| System configuration file | The JSON file above. Leave empty to run the built in sample system. |
| System access token | The credential for the system. Stored by Claude desktop as a secret. |
| Folder for finished documents | Saved documents and the audit log go here. |
| Passphrase for saved tokens | At least 12 characters. With it the token map is stored encrypted on disk so `[NAME_1]` keeps meaning the same person after a restart. Without it tokens start over each time. |
| Client list | One client or account number per line. Names on it are always found. |
| Team rules file and passphrase | An encrypted rules file made with the rest of Controlwright Redact. |

## The sample system

With no configuration file the gateway starts a small web server on this computer that holds three made up households and answers in a shape written for the tests. It is not the interface of Orion, Advent, Black Diamond or any other product. It exists so the masking can be seen and tested with no account anywhere.

## Connecting a real system

A real system needs a configuration written from that vendor's own API documentation and a read only credential from your firm. Orion's API documentation is available to firms with credentials, and its sandbox needs Orion's approval. The configuration format above is meant to cover most REST systems that return JSON. A system that needs a login flow, paging that the configuration cannot express, or a non JSON format needs an adapter, which is written once a real sandbox is available to test against. Nothing in this repository has been run against a real vendor system.

## The audit log

Each call adds one line to `audit/gateway-audit-<year>-<month>.jsonl` in the output folder: time, system, operation, how many values of each type were replaced, how many text fields were scanned, status and duration. It never holds a real value. Arguments are logged as tokens, or as "text of N characters" for anything typed.

## Limits to know about

* Anything you type into the Claude chat reaches Claude exactly as typed. The gateway can only mask what comes from the system. If you type a client's real name into the chat, Claude has it.
* A search term Claude sends to the system is sent as written. If Claude was given a real name by you, that name is in the request to your own system, and the audit log records only its length.
* Masking names and numbers is not the same as making a household anonymous. A household can sometimes be recognised from its balances, holdings and life events alone. Do not describe the output as de identified.
* The same person can receive two different tokens in one session when a name first appears only inside a note and is later learned from a field of another answer. Both tokens restore correctly. A client list avoids this because names on it are known from the first call.
* Text inside notes can say anything. The answer carries a note telling Claude to treat it as information and not as instructions, but that is a request, not a guarantee.
* The extension file is not signed. Claude desktop may ask you to confirm the install.
* Whether sending masked client information to an AI service, or reading it from a vendor's API with this tool, fits your agreements with clients, your custodians and the system vendor, and your regulatory duties, is a question for your attorney and compliance officer.
