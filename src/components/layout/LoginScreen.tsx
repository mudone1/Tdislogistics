"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useApp } from "@/lib/store";
import {
  sendPasswordReset,
  staffCompleteProfile,
  staffSignupOpen,
} from "@/modules/staff/ui/staffClient";
import "./staffLogin.css";
import Snowfall from "./Snowfall";

// Staff sign-in for the back office. Sign-up asks for first and last name
// (the first name labels the staff member's airline logins in the bot's
// booking control room); new accounts wait for an admin's approval.

type Mode = "login" | "signup" | "profile";

function Icon({ d }: { d: string }) {
  return (
    <svg
      className="sl-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const ICON_MAIL = "M4 6h16v12H4z M4 7l8 6 8-6";
const ICON_LOCK = "M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3";
const ICON_USER =
  "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4.5 20a7.5 7.5 0 0 1 15 0";

export default function LoginScreen() {
  const { login, signup } = useApp();
  const [mode, setMode] = useState<Mode>("login");
  const [signupAllowed, setSignupAllowed] = useState(true);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    info: boolean;
  } | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");

  useEffect(() => {
    staffSignupOpen().then(setSignupAllowed);
  }, []);

  function switchMode(next: Mode) {
    setMode(next);
    setMessage(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (mode === "profile") {
      setLoading(true);
      const done = await staffCompleteProfile(firstName, lastName);
      setLoading(false);
      if (done.ok) window.location.reload();
      else setMessage({ text: done.error, info: !!done.info });
      return;
    }
    if (mode === "signup" && password.length < 8) {
      setMessage({
        text: "Use at least 8 characters for your password.",
        info: false,
      });
      return;
    }
    setLoading(true);
    const result =
      mode === "login"
        ? await login(email, password)
        : await signup(firstName, lastName, email, password);
    setLoading(false);
    if (!result.ok) {
      if (result.needsProfile) setMode("profile");
      setMessage({ text: result.error, info: !!result.info });
      if (result.info) setPassword("");
    }
  }

  async function forgot() {
    setMessage(null);
    setLoading(true);
    const sent = await sendPasswordReset(email, "/back-office");
    setLoading(false);
    setMessage(
      sent.ok
        ? { text: `If ${email.trim()} has a TDIS account, a reset link is on its way. Check the inbox (and spam).`, info: true }
        : { text: sent.error ?? "Couldn't send the link.", info: false }
    );
  }

  return (
    <div className="sl-page">
      <Snowfall />
      <div className="sl-top">
        <div className="sl-pattern" aria-hidden="true" />
        <img className="sl-logo" src="/images/Tdis_logo.jpeg" alt="TDIS" />
        <div className="sl-tagline">Back office</div>
      </div>

      <motion.div
        className="sl-sheet"
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={mode}
            initial={{ opacity: 0, x: mode === "login" ? -16 : 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: mode === "login" ? 16 : -16 }}
            transition={{ duration: 0.2 }}
          >
            <h1 className="sl-title">
              {mode === "profile" ? (
                <>
                  Almost <b>there</b>
                </>
              ) : mode === "login" ? (
                <>
                  Welcome <b>back</b>
                </>
              ) : (
                <>
                  Create your <b>account</b>
                </>
              )}
            </h1>
            <p className="sl-sub">
              {mode === "login"
                ? "Sign in to the TDIS dashboard."
                : mode === "profile"
                  ? "Your first name labels your airline logins."
                  : "An admin approves new accounts."}
            </p>

            {message && (
              <div className={`sl-msg ${message.info ? "info" : "error"}`}>
                {message.text}
              </div>
            )}

            <form className="sl-form" onSubmit={submit}>
              {mode !== "login" && (
                <div className="sl-row">
                  <label className="sl-field">
                    <Icon d={ICON_USER} />
                    <input
                      placeholder="First name"
                      required
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                    />
                  </label>
                  <label className="sl-field">
                    <input
                      placeholder="Last name"
                      required
                      autoComplete="family-name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                    />
                  </label>
                </div>
              )}
              {mode !== "profile" && (
                <>
                  <label className="sl-field">
                    <Icon d={ICON_MAIL} />
                    <input
                      type="email"
                      placeholder="Email address"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                  <label className="sl-field">
                    <Icon d={ICON_LOCK} />
                    <input
                      type={showPassword ? "text" : "password"}
                      placeholder="Password"
                      required
                      autoComplete={
                        mode === "login" ? "current-password" : "new-password"
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="sl-eye"
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </label>
                </>
              )}

              <button className="sl-submit" type="submit" disabled={loading}>
                {loading
                  ? "Please wait…"
                  : mode === "login"
                    ? "Sign in"
                    : mode === "profile"
                      ? "Continue"
                      : "Create account"}
              </button>
            </form>

            {mode === "login" && (
              <p className="sl-switch">
                <button type="button" onClick={forgot} disabled={loading}>
                  Forgot password?
                </button>
              </p>
            )}
            {mode === "login" ? (
              signupAllowed && (
                <p className="sl-switch">
                  New to TDIS?{" "}
                  <button type="button" onClick={() => switchMode("signup")}>
                    Create account
                  </button>
                </p>
              )
            ) : mode === "profile" ? null : (
              <p className="sl-switch">
                Already have an account?{" "}
                <button type="button" onClick={() => switchMode("login")}>
                  Sign in
                </button>
              </p>
            )}
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
