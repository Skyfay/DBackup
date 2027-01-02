# SSO / OIDC

Sign in to DBackup through an OpenID Connect provider like Authentik, Authelia, Keycloak or Pocket ID.

## Supported Providers

| Provider | Asks for |
| :--- | :--- |
| **Authelia** | Its URL, every endpoint is read from it |
| **Authentik** | Its base URL and the slug of the DBackup application |
| **Keycloak** | Its URL and the realm of the client |
| **Pocket ID** | Its URL, every endpoint is read from it |
| **Any OpenID Connect provider** | The issuer and every endpoint by hand |

The four named providers read their endpoints from the OpenID configuration of the provider. Any other provider, like Zitadel, Kanidm or Microsoft Entra ID, works with the last one.

## The SSO Tab

Open **Users & Groups → SSO**, with more than one tenant **Platform → Users & Groups → Sign-in providers**. Seeing it needs `settings:read` from the group in the home tenant or `platform-sign-in:read` from a [platform group](/user-guide/admin/tenants#platform-groups). `settings:read` of someone without a platform group shows every provider. Someone of a platform group of selected tenants, whichever of the two they hold, sees the providers of the platform and of those tenants. Beside a provider show only the people whose accounts you may see through `platform-accounts:read` or `platform-accounts:write` and your own account, and the numbers above the list count only those. Only a platform admin adds, changes, switches and deletes providers, since a provider signs in as anyone of its emails.

::: warning A provider holds the keys to every account
A provider that names the email of a user in DBackup signs in as that user, and DBackup asks no second factor after a sign-in through a provider. That is why only a platform admin adds or changes one. Add only providers you run or trust.
:::

The strip above the list shows how many providers are on, how many people are linked through them, who has no password or passkey and signs in only through a provider, the sign-ins of the last 30 days, and whether password sign-in is on. The line under the list says whether passkeys are on, which providers the login page shows, and where `OIDC_AUTO_REDIRECT` sends it.

Each provider shows where it signs in, who is linked through it, the last sign-in and what happens to someone new. A click opens it in a panel:

- **In the provider** lists what to set up there, each value with Copy: the redirect URI, the scopes and the client ID. The client secret is only marked as saved, DBackup never sends it to the browser.
- **New people** says whether the provider adds someone on their first sign-in, and to which group.
- **Linked people** lists everyone who signed in through it and when. **No other way in** marks someone without a password, a passkey or another provider that is on.
- **Endpoints** shows what the provider was saved with. **Check connection** reads them again and says when the provider now answers with others.

## Adding a Provider

1. Click **New provider** and pick the provider.
2. Fill in its fields. Once they are, leaving one reads the OpenID configuration of the provider and shows **Found**, or why it was not reached. Any other OpenID Connect provider takes its endpoints as typed.
3. The box on the right says what to set up in the provider. Create the client there with the callback URL it shows, and copy its client ID and secret into the fields.
4. Leave **Add new people on their first sign-in** on and pick their group, or switch it off, see [New People](#new-people).
5. Click **Create provider**. DBackup reads the endpoints once more and saves them.

The **Provider ID** is the end of the callback URL, like `https://backup.example.com/api/auth/sso/callback/pocket-id`. It can be changed while the provider is new and stays once it is saved.

::: tip The address in the callback URL
The callback URL starts with `BETTER_AUTH_URL`. Set it to the address people open DBackup at, or the provider sends them back to the wrong place. Signing in through a provider works only at that address, not at a further one from `TRUSTED_ORIGINS`.
:::

## Changing a Provider

- **Edit** changes every field but the type and the provider ID. The client secret shows as saved, **Replace** takes a new one. A change applies to the next sign-in.
- **Disable** stops every sign-in through the provider, one already on its way at the provider included. The links stay, so switching it on again lets everyone back in. When someone has no other way in, it asks first and names them.
- **Delete** removes the provider and every link to it. Its dialog lists everyone linked and marks who cannot sign in afterwards, until someone sets a password for them. **Disable instead** keeps the links.

## New People

With **Add new people on their first sign-in**, someone the provider knows gets an account in DBackup when they first sign in, in the group picked for the provider in the home tenant. The audit log says so, like "Signed up through Authentik into the group Operators". With **No group** they belong to no tenant and see nothing until someone picks a group for them or they accept an [invitation](/user-guide/admin/tenants#invitations).

::: tip Customers and a shared provider
Where the people of customers sign in through the provider too, give it **No group**. A new account then joins the home tenant only when someone puts it there, and the people of a customer join their tenant with an invitation link.
:::

Without it only people who already have an account in DBackup sign in through the provider. Their account is linked by its email on their first sign-in, when the provider marks the email as verified, and someone new is turned away.

Deleting a group moves the new people of its providers where its members go, also for a provider of the platform. The group they go to may do no more than whoever deletes may, like for its members. With **No group** a provider of the platform adds them without a group, and a provider of a tenant stops adding people, since it adds them into a group of its tenant only.

A provider of the platform links an account that works only in customer tenants just for someone signed in to that account already, who clicks **Link** beside the provider under **Profile**. A first sign-in through it never takes over such an account by its email, and ends on the login page with **Account not linked**. A provider signs in only accounts linked to it.

A provider links an account by its email only when an admin set that email: under **New user**, under **Edit**, or a provider that added the account. An email someone picked themselves, on their own profile or for the account an [invitation](/user-guide/admin/tenants#invitations) made, could be the address of another person, so no provider links the account by it, also none of a tenant. Its owner links the provider with **Link** under **Profile** while signed in, until an admin gives the account another email. A refused link changes nothing, so a second try ends the same way. An account that a customer's admin takes out of its last customer tenant counts as such an account too.

## Providers of a Tenant

A provider belongs to the platform or to one [tenant](/user-guide/admin/tenants), set under **Belongs to**. A customer that brings its own identity provider, like Microsoft Entra ID, gets a provider of its tenant:

- It never shows as a button. Someone types an email of its domain, the login page says "acme.ch signs in with Acme Entra ID" and offers **Continue with Acme Entra ID**. The page asks the server about the one domain typed, so it never lists the domains of the customers.
- It needs an **Email domain**, and while it adds new people, a group of its tenant. Without a group it adds nobody. One domain belongs to one provider, also among the providers of the platform.
- It signs in only emails of exactly its domain, never a subdomain, a platform admin or an account of a platform group.
- New people land in its tenant with its group. Without that, only members of the tenant sign in through it.
- It never links or signs in an account that works in other tenants but not in its own, also one linked before, since another tenant made that account. An account that works in no tenant counts as one of the home tenant, whose admins set its password, so a provider of a customer tenant never links or signs it in either. Such a person joins the tenant through an [invitation](/user-guide/admin/tenants#invitations).
- A provider of a customer tenant signs in only accounts that work in its tenant alone. An account that also works in another tenant, the home tenant included, is refused like a platform admin or an account of a platform group, also one linked before, and the login page says **Not through this provider**. The customer runs that provider, so it never opens the data of another tenant. Such an account signs in with its password, a passkey or a provider of the platform. The [invitation](/user-guide/admin/tenants#invitations) page warns an account before it joins a second tenant, naming the providers that stop signing it in. A provider of the home tenant keeps signing in its people who work in customer tenants too.
- A provider of the platform adds nobody whose email has its domain. The login page then says **Your organization has its own sign-in**, and the person enters their email to sign in through the provider of their tenant.
- An account outside its tenant gets an email of its domain only from a platform admin or someone who manages the accounts of the platform, see [People in a Tenant](/user-guide/admin/tenants#people-in-a-tenant), so the admin of another tenant never makes an account it would sign in to.
- Deleting the tenant deletes its providers and the links to them. The accounts stay.

Only a platform admin adds and changes either kind, and every change goes into the audit log of the home tenant. DBackup does not check that a tenant owns its domain, so never give a tenant a domain like `gmail.com`.

## Provider Notes

### Authelia

::: warning The client secret is stored hashed in Authelia
Since Authelia 4.38 the `client_secret` in `configuration.yml` has to be a **hash**, while DBackup needs the **plaintext** value. Generate a pair with:

```bash
authelia crypto hash generate pbkdf2 --variant sha512 --random --random.length 72
```

Put the `Digest` in the configuration of Authelia and the `Random Password` into DBackup. Pasting the hash into DBackup ends in `invalid_client` at sign-in.
:::

```yaml
identity_providers:
  oidc:
    clients:
      - client_id: dbackup
        client_name: DBackup
        client_secret: '$pbkdf2-sha512$...'  # the Digest, not the plaintext
        redirect_uris:
          - 'https://backup.example.com/api/auth/sso/callback/authelia'
        scopes: [openid, profile, email]
```

### Authentik

Create an OAuth2/OpenID provider and an application for DBackup. The **Application slug** is the slug of the application, the endpoints come from `{base URL}/application/o/{slug}/.well-known/openid-configuration`.

### Keycloak

Create an OpenID Connect client with **Client authentication** on, and copy its secret from the **Credentials** tab. For Keycloak before version 18, include `/auth` in the URL, like `https://auth.example.com/auth`.

### Pocket ID

Create an OIDC client named DBackup under **Administration → OIDC Clients** with the callback URL of the panel, and copy its client ID and secret into DBackup. Two settings of Pocket ID decide who gets in:

- **Allowed User Groups** on the **Access** tab of the client. A new client lets only the groups picked there sign in, none at first, so every sign-in ends at Pocket ID with `You are not allowed to access this service`. Pick **All Users** or the groups of the people who sign in to DBackup.
- **Emails verified by default** under **Application Configuration → Email**. Without it Pocket ID marks no email as verified, so DBackup links no account by its email and the sign-in ends with **Email not confirmed**, also through **Link** under **Profile**. It marks the email of a user made from then on and of a user whose email changes, not of the users there before. Someone new still signs up without it.

### Any OpenID Connect provider

It asks for the issuer, the authorization, token and user info endpoints, and the JWKS endpoint if the provider has one. The discovery document of the provider, at `{issuer}/.well-known/openid-configuration`, lists all of them.

DBackup trusts the host of the issuer by itself. When the discovery document names endpoints on other hosts, sign-in stops with `Untrusted OIDC discovery URL` until their origins are in `TRUSTED_ORIGINS`, see [Installation](/user-guide/installation). Google is such a provider: with the issuer `https://accounts.google.com` it needs `https://oauth2.googleapis.com,https://openidconnect.googleapis.com,https://www.googleapis.com`.

## Login Page

Every provider of the platform that is on shows as a button with its logo on the login page. With an **Email domain**, the login page asks for the email first, says under it which provider an email of that domain signs in with, and its button goes there. A provider takes one domain. A provider of a tenant is reached by its domain only, see [Providers of a Tenant](#providers-of-a-tenant).

Two environment variables change the login page. Both are set on the container rather than in the UI, because either one can lock you out and the lever has to work without signing in.

### Switching off password login

`DISABLE_EMAIL_LOGIN=true` removes the email and password form. Only SSO and passkeys remain, and the endpoints are rejected server-side rather than just hidden. Administrators keep creating users and resetting passwords under **Users**, since an account often has to exist before it can link to an SSO identity. Passkey login has its own switch under **Settings → Sign-in**.

::: warning Order matters on a new instance
Create the first administrator and configure your provider **before** setting this. There is no bootstrap exception, on an empty instance it leaves no way to sign in and no way to create an account.
:::

### Skipping the login page entirely

`OIDC_AUTO_REDIRECT` takes the **provider ID** of a provider of the platform and sends visitors straight to that provider:

```bash
OIDC_AUTO_REDIRECT=authentik
```

The redirect is skipped after a failed sign-in, so the error is readable instead of looping, and on the page load right after signing out, so signing out works. An ID matching no enabled provider, or a provider of a tenant, logs an error at startup and leaves the redirect off rather than stopping the application.

While it waits for the provider, the page offers **Sign in another way**, which shows the login form for that one visit.

::: warning A provider that never answers
Nothing in the URL turns the redirect off. If the provider is unreachable or misconfigured for longer, remove the variable and restart.
:::

## Troubleshooting

### Redirect URI mismatch

The provider refuses the sign-in before it asks for a password. Copy the redirect URI from the panel of the provider into the client at the provider, it has to match exactly.

### invalid_client at sign-in

The client secret is wrong. For Authelia, DBackup needs the plaintext secret, not its hash. Paste the right one with **Edit → Replace**.

### Account not found

The provider does not add new people, and nobody in DBackup has the email the provider sent. Create the user under **Users** first, or switch on **Add new people on their first sign-in**.

### Email not confirmed

An account in DBackup has the email the provider sent, but the provider does not mark it as verified (`email_verified`), so DBackup does not link the two. **Link** under **Profile** needs the same. Have the provider mark the emails of its people as verified, like **Emails verified by default** in [Pocket ID](#pocket-id).

### Reached over HTTPS, endpoints over HTTP

```
The provider is reached over HTTPS but names its Authorization and Token endpoint over plain HTTP
```

The reverse proxy in front of the provider does not send `X-Forwarded-Proto`, so the provider believes it runs on plain HTTP. Fix the proxy of the provider, not DBackup.

### The provider could not be reached

DBackup reads the configuration of the provider from the server, not from the browser. Check that the container resolves the host of the provider and trusts its certificate.

A certificate from your own CA is not trusted by default. Mount the certificate of the CA as a PEM file, name it in `NODE_EXTRA_CA_CERTS` and start the container again:

```yaml
services:
  dbackup:
    environment:
      - NODE_EXTRA_CA_CERTS=/certs/my-ca.crt
    volumes:
      - ./my-ca.crt:/certs/my-ca.crt:ro
```

The user of the container (`PUID`) has to be able to read the file. DBackup trusts this CA beside the public ones.

## Next Steps

- [User Management](/user-guide/admin/users) - the people and how they sign in
- [Groups & Permissions](/user-guide/admin/permissions) - what the group of new people may do
- [Audit Log](/user-guide/admin/audit-log) - every sign-in, with the provider it came through

Provider logos from [selfh.st/icons](https://selfh.st/icons/) (CC BY 4.0) and [Simple Icons](https://simpleicons.org/) (CC0).
