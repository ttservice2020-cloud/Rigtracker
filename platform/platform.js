"use strict";

(() => {
  const get = id => document.getElementById(id);
  const client = window.supabase?.createClient(
    "https://pxxikzzfrcncwufpzdfp.supabase.co",
    "sb_publishable_7yQMjUtCtnHC6jgRF4ROLA_CmgsHaZo"
  );
  const keys = ["total_profiles", "confirmed_accounts", "new_accounts", "recent_sign_ins",
    "fleet_admin", "owner_op", "company_driver", "mechanic", "office", "dispatch_office"];
  const number = new Intl.NumberFormat();
  let request = 0;

  function showAccess(message, hasSession = false) {
    request += 1;
    for (const key of keys) get(key).textContent = "";
    get("overview").hidden = true;
    get("access").hidden = false;
    get("access-message").textContent = message;
    get("sign-in").hidden = hasSession || !client;
    get("sign-out").hidden = !hasSession;
    get("refresh").disabled = false;
  }

  async function refresh() {
    const current = ++request;
    const dashboardVisible = !get("overview").hidden;
    get("refresh").disabled = true;
    const status = get(dashboardVisible ? "overview-status" : "access-message");
    status.textContent = "Loading profile counts…";
    try {
      const {data, error} = await client.rpc("get_platform_owner_overview");
      if (current !== request) return;
      if (error?.code === "42501") {
        showAccess("This account doesn’t have Platform Owner access. Sign out to switch accounts.", true);
        return;
      }
      if (error) throw error;
      if (!data || !keys.every(key => Number.isSafeInteger(data[key]) && data[key] >= 0)) throw new Error();
      for (const key of keys) get(key).textContent = number.format(data[key]);
      get("access").hidden = true;
      get("overview").hidden = false;
      get("sign-out").hidden = false;
      get("overview-status").textContent = "Updated " + new Date().toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
    } catch {
      if (current !== request) return;
      showAccess("Couldn’t load the owner dashboard. Sign out and try again.", true);
    } finally {
      if (current === request) get("refresh").disabled = false;
    }
  }

  if (!client) {
    showAccess("Sign-in could not start. Refresh this page to try again.");
    return;
  }

  get("sign-in").addEventListener("submit", async event => {
    event.preventDefault();
    const button = get("submit");
    if (button.disabled) return;
    button.disabled = true;
    const password = get("owner-password");
    get("access-message").textContent = "Signing in…";
    try {
      const {error} = await client.auth.signInWithPassword({
        email: get("owner-email").value.trim(), password: password.value
      });
      if (error) throw error;
      password.value = "";
      await refresh();
    } catch {
      showAccess("Couldn’t sign in. Check your email and password and try again.");
    } finally {
      button.disabled = false;
    }
  });
  get("sign-out").addEventListener("click", async () => {
    const button = get("sign-out");
    button.disabled = true;
    showAccess("Signing out…", true);
    try {
      const {error} = await client.auth.signOut({scope: "local"});
      if (error) throw error;
      showAccess("Sign in with your owner account.");
    } catch {
      showAccess("Couldn’t sign out. Try again.", true);
    } finally {
      button.disabled = false;
    }
  });
  get("refresh").addEventListener("click", refresh);
  client.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT") showAccess("Sign in with your owner account.");
  });

  async function start() {
    try {
      const {data, error} = await client.auth.getSession();
      if (error) throw error;
      if (data.session) await refresh();
      else showAccess("Sign in with your owner account.");
    } catch {
      showAccess("Couldn’t check your session. Sign in again.");
    }
  }

  void start();
})();
