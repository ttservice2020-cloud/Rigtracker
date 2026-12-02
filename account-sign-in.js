"use strict";

const accountSignIn = {
  mount({client, showMessage, openAccount, checkPassword, passwordHint}) {
    const byId = id => document.getElementById(id);
    const form = byId("authForm");
    const accountType = byId("signupAccountType");
    const login = byId("email");
    const password = byId("password");
    const fleetId = byId("signupFleetId");
    const companyFields = byId("companySignupFields");
    const submit = byId("authSubmit");
    const switchMode = byId("authSwitch");
    const forgot = byId("authForgot");
    const resend = byId("authResend");
    const officeDomain = "@fleet-login.rigtrackerpro.com";
    const emailPattern = /^[^\s@]+@[^\s@]+$/;
    const officePattern = /^[a-z0-9]{1,20}-[0-9]{1,6}$/i;
    const redirectTo = window.location.origin;
    let signup = false;
    let busy = false;
    let confirmAddress = "";

    function toggleField(input, visible) {
      input.closest(".login-field").classList.toggle("hidden", !visible);
      input.disabled = !visible;
    }

    function render() {
      const address = login.value.trim().toLowerCase();
      const canSendEmail = !officePattern.test(address) && !address.endsWith(officeDomain);
      byId("authHeading").textContent = signup ? "Create an account" : "Welcome back";
      byId("authEmailLabel").textContent = signup ? "Email address" : "Email or office username";
      login.type = signup ? "email" : "text";
      login.placeholder = signup ? "Enter your email address" : "Email or username, like tts-106106";
      password.autocomplete = signup ? "new-password" : "current-password";
      submit.textContent = signup ? "Create Account" : "Sign In";
      byId("authSwitchLabel").textContent = signup ? "Already have an account?" : "New to RigTracker Pro?";
      switchMode.textContent = signup ? "Sign In" : "Create an account";
      toggleField(accountType, signup);
      toggleField(fleetId, signup && accountType.value === "fleet");
      const showCompanyFields = signup && accountType.value === "company_driver";
      companyFields.disabled = !showCompanyFields;
      companyFields.classList.toggle("hidden", !showCompanyFields);
      byId("authForgotRow").classList.toggle("hidden", signup || !canSendEmail);
      byId("authConfirmRow").classList.toggle("hidden", signup || !confirmAddress || address !== confirmAddress);
    }

    function getEmail({allowOffice = false} = {}) {
      const value = login.value.trim();
      if (allowOffice && officePattern.test(value)) return value.toLowerCase() + officeDomain;
      if (emailPattern.test(value) && (allowOffice || !value.toLowerCase().endsWith(officeDomain))) return value;
      showMessage(allowOffice ? "Enter your email address or office username." : "Enter your email address.");
      login.focus();
      return null;
    }

    async function submitForm(event) {
      event.preventDefault();
      if (busy) return;
      if (!client) {
        showMessage("Sign-in could not start. Refresh the page and try again.");
        return;
      }
      const email = getEmail({allowOffice: !signup});
      if (!email) return;
      const isSignup = signup;
      busy = true;
      submit.disabled = true;
      try {
        if (isSignup) {
          if (!checkPassword(password.value)) {
            showMessage(passwordHint);
            password.focus();
            return;
          }
          const role = accountType.value;
          const data = {account_type: role};
          if (role === "fleet") data.requested_fleet_id = fleetId.value.trim().toLowerCase();
          if (role === "company_driver") {
            for (const input of companyFields.querySelectorAll("input")) {
              const value = input.value.trim();
              if (!value) {
                showMessage("Complete all Company Driver fields.");
                input.focus();
                return;
              }
              data[input.name] = value;
            }
          }
          const result = await client.auth.signUp({email, password: password.value, options: {data, emailRedirectTo: redirectTo}});
          if (result.error) throw result.error;
          password.value = "";
          for (const input of companyFields.querySelectorAll("input")) input.value = "";
          signup = false;
          confirmAddress = result.data.session ? "" : email.toLowerCase();
          render();
          if (result.data.session) await openAccount(result.data.user, false);
          else showMessage("Check your email for the link to confirm your account.");
        } else {
          const result = await client.auth.signInWithPassword({email, password: password.value});
          if (result.error) throw result.error;
          password.value = "";
          confirmAddress = "";
          render();
          await openAccount(result.data.user, true);
        }
      } catch (error) {
        if (!isSignup && error.code === "email_not_confirmed") {
          confirmAddress = email.toLowerCase();
          render();
          showMessage("Confirm your email first. You can request a new confirmation link here.");
        } else {
          showMessage(email.toLowerCase().endsWith(officeDomain) ? "Sign-in failed. Check your office username and password."
            : error.message || "Sign-in failed. Please try again.");
        }
      } finally {
        busy = false;
        submit.disabled = false;
      }
    }

    async function sendLink(button, type) {
      if (busy || button.disabled || !client) return;
      const email = getEmail();
      if (!email) return;
      button.disabled = true;
      try {
        const {error} = type === "confirmation"
          ? await client.auth.resend({type: "signup", email, options: {emailRedirectTo: redirectTo}})
          : await client.auth.resetPasswordForEmail(email, {redirectTo});
        if (error) throw error;
        showMessage(type === "confirmation" ? "Check your email for the confirmation link." : "Check your email for a password reset link.");
      } catch (error) {
        showMessage(error.message || "The email link could not be sent. Try again.");
      } finally {
        button.disabled = false;
      }
    }

    form.addEventListener("submit", submitForm);
    accountType.addEventListener("change", render);
    login.addEventListener("input", render);
    switchMode.addEventListener("click", () => {
      if (busy) return;
      signup = !signup;
      render();
      (signup ? accountType : login).focus();
    });
    forgot.addEventListener("click", () => { void sendLink(forgot, "password"); });
    resend.addEventListener("click", () => { void sendLink(resend, "confirmation"); });
    render();
  }
};
