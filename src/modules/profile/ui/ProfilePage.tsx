import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Check, Cloud, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { officialName, personName, useAuth } from "@modules/auth";
import { SyncIndicator } from "@modules/sync-offline";
import { PersonalTokensSection } from "@modules/integrations";
import { useWorkspace } from "@modules/workspaces";
import { SUPPORTED_LANGUAGES, type Language } from "@shared/i18n";
import { useTheme } from "@shared/theme/useTheme";
import { parseStamp } from "@shared/time/stamp";
import { InfoTip } from "@shared/ui/InfoTip";
import { SegmentedControl } from "@shared/ui/SegmentedControl";
import { TruncatedText } from "@shared/ui/TruncatedText";
import { useBreakpoint } from "@shared/ui/useBreakpoint";
import { profileApi } from "../api/profileApi";
import { AccountSecuritySection } from "./AccountSecuritySection";
import type { Profile } from "../model/types";
import "./ProfilePage.css";

type NamesForm = { displayName: string; firstName: string; lastName: string };
const EMPTY_FORM: NamesForm = { displayName: "", firstName: "", lastName: "" };
const namesOf = (p: NamesForm): NamesForm => ({
  displayName: p.displayName,
  firstName: p.firstName,
  lastName: p.lastName,
});

/** Two-letter avatar from the display name (same rule as the user menu). */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1 ? parts[0][0] + parts[1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase();
}

/** Perfil (SPEC §8, `ScrPerfil.dc.html`): who you are (avatar, name, email,
 *  sync status), your alias and official name, and your preferences (language
 *  and theme). On mobile «Cerrar sesión» is also here, as in the prototype
 *  (the avatar in the mobile bar opens the user menu too). The recovery key stays here until Administración › Seguridad mounts
 *  it (RED-V4), which then removes it from this page. */
export function ProfilePage() {
  const { t, i18n } = useTranslation();
  // The local store writes UTC with no zone: read it as UTC (FIX-46), or the
  // times show hours off.
  const when = (iso: string) => {
    const d = parseStamp(iso);
    return Number.isNaN(d.getTime())
      ? iso
      : new Intl.DateTimeFormat(i18n.resolvedLanguage, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(d);
  };
  const { user, logout, updateUser } = useAuth();
  const mobile = useBreakpoint() === "mobile";
  const [profile, setProfile] = useState<Profile | null>(null);
  const [form, setForm] = useState<NamesForm>(EMPTY_FORM);
  // The names as stored (or as seeded): «Guardar» is enabled only when the
  // form differs from them, and saving without changes writes nothing (NC-3).
  const [baseline, setBaseline] = useState<NamesForm>(EMPTY_FORM);
  const dirty = (Object.keys(form) as (keyof NamesForm)[]).some(
    (key) => form[key] !== baseline[key],
  );
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );

  // The form stays disabled until the first load ends: typing earlier would be
  // overwritten, and an empty required field would silently block the submit.
  const [loaded, setLoaded] = useState(false);
  // The user object is replaced when the session refreshes, which runs the load
  // again: from the first keystroke on, a load no longer touches the form.
  const edited = useRef(false);

  // Load the stored profile, seeding the form from the signed-in user if none
  // (or if it cannot be read: the form must not stay disabled).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = await profileApi.get(user?.id).catch(() => null);
      if (cancelled) return;
      if (stored) setProfile(stored);
      const source = stored ?? user;
      if (source && !edited.current) {
        const names = namesOf(source);
        setForm(names);
        setBaseline(names);
      }
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const update =
    (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => {
      edited.current = true;
      if (status === "saved") setStatus("idle");
      setForm((f) => ({ ...f, [key]: event.target.value }));
    };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!dirty) return;
    setStatus("saving");
    try {
      const saved = await profileApi.upsert(form, user?.id);
      setProfile(saved);
      // The stored names are the new baseline (and what the form shows, in
      // case the store normalised them): «Guardar» goes back to disabled.
      const names = saved ? namesOf(saved) : form;
      setForm(names);
      setBaseline(names);
      setStatus("saved");
      if (saved) {
        const { displayName, firstName, lastName } = saved;
        await updateUser({ displayName, firstName, lastName }).catch(() => undefined);
      }
    } catch {
      setStatus("error");
    }
  }

  // The profile shows the alias and the official name (GLOSARIO, FIX-43):
  // the alias first, as the shell does for oneself; the official name, the
  // one records and acts carry, under it.
  const person = {
    displayName: profile?.displayName ?? user?.displayName,
    firstName: profile?.firstName ?? user?.firstName,
    lastName: profile?.lastName ?? user?.lastName,
  };
  const official = officialName(person);
  const shownName = person.displayName?.trim() || personName(person);

  return (
    <section className="profile screen-root" aria-labelledby="profile-title">
      <header className="profile__header ui-backdrop">
        <h1 id="profile-title" className="t-page-title">
          {t("profile.title")}
        </h1>
        <p className="profile__subtitle">{t("profile.subtitle")}</p>
      </header>

      <div className="profile__body">
        <form
          className="profile-card profile__form"
          onSubmit={onSubmit}
          aria-busy={!loaded}
        >
          <div className="profile__who">
            <span className="profile__avatar" aria-hidden="true">
              {initials(user?.displayName || shownName || "?")}
            </span>
            <div className="profile__identity">
              <span className="profile__name">{shownName}</span>
              {official && official !== shownName && (
                <span className="profile__official" data-testid="profile-official">
                  {official}
                </span>
              )}
              {user?.isAdmin && (
                <span className="profile__admin" data-testid="profile-admin">
                  {t("profile.serverAdmin")}
                </span>
              )}
              {user && (
                <TruncatedText className="profile__email" value={user.email} />
              )}
              {mobile && (
                <button
                  type="button"
                  className="profile__logout"
                  onClick={() => void logout()}
                >
                  <LogOut size={15} aria-hidden="true" />
                  {t("auth.logout")}
                </button>
              )}
            </div>
            <SyncIndicator />
          </div>

          <div className="profile__row">
            <Field
              id="displayName"
              label={t("profile.displayName")}
              value={form.displayName}
              onChange={update("displayName")}
              disabled={!loaded}
              required
            />
          </div>
          <div className="profile__row">
            <Field
              id="firstName"
              label={t("profile.firstName")}
              value={form.firstName}
              onChange={update("firstName")}
              disabled={!loaded}
              required
            />
            <Field
              id="lastName"
              label={t("profile.lastName")}
              value={form.lastName}
              onChange={update("lastName")}
              disabled={!loaded}
              required
            />
          </div>

          <div className="profile__actions">
            {!loaded && (
              <span className="profile__status" role="status">
                {t("common.loading")}
              </span>
            )}
            {status === "saved" && (
              <span className="profile__status" role="status">
                {t("profile.saved")}
              </span>
            )}
            {status === "error" && (
              <span
                className="profile__status profile__status--error"
                role="alert"
              >
                {t("profile.error")}
              </span>
            )}
            <button
              className="profile__save"
              type="submit"
              disabled={!loaded || !dirty || status === "saving"}
            >
              <Check size={16} aria-hidden="true" />
              {status === "saving" ? t("profile.saving") : t("profile.save")}
            </button>
          </div>

          {profile && (
            <dl className="profile__audit" aria-label={t("profile.auditTitle")}>
              <div>
                <dt>{t("profile.createdAt")}</dt>
                <dd title={profile.createdAt}>{when(profile.createdAt)}</dd>
              </div>
              <div>
                <dt>{t("profile.updatedAt")}</dt>
                <dd title={profile.updatedAt}>{when(profile.updatedAt)}</dd>
              </div>
            </dl>
          )}
        </form>

        <AccountSecuritySection />

        <PersonalTokens />

        <Preferences />
      </div>
    </section>
  );
}

/** «Tokens personales» (INT-02, ADR-0052): for the CLI; needs the server. */
function PersonalTokens() {
  const { workspaces } = useWorkspace();
  const { offline } = useAuth();
  if (offline) return null;
  return <PersonalTokensSection workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))} />;
}

function Field({
  id,
  label,
  required,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
}) {
  return (
    <div className="profile__field">
      <label htmlFor={id}>
        {label}
        {required && (
          <span className="profile__req" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      <input id={id} name={id} required={required} {...rest} />
    </div>
  );
}

function Preferences() {
  const { t, i18n } = useTranslation();
  // The preference, not the resolved mode: «Según el sistema» stays chosen (NC-022).
  const { preference, setPreference } = useTheme();
  const language = (i18n.resolvedLanguage ?? "es") as Language;
  return (
    <section
      className="profile-card profile-prefs"
      aria-labelledby="profile-prefs-title"
    >
      <h2 id="profile-prefs-title" className="profile-card__title">
        {t("profile.preferences")}
      </h2>
      <div className="profile-pref">
        <div className="profile-pref__text">
          <span className="profile-pref__name">{t("profile.language")}</span>
          <span className="profile-pref__synced">
            <Cloud size={13} aria-hidden="true" />
            {t("profile.synced")}
          </span>
        </div>
        <div className="profile-pref__control">
          <SegmentedControl
            label={t("profile.language")}
            value={language}
            onChange={(lng) => void i18n.changeLanguage(lng)}
            options={SUPPORTED_LANGUAGES.map((lng) => ({
              value: lng,
              label: t(`language.${lng}`),
            }))}
            testId="profile-language"
          />
        </div>
      </div>
      <div className="profile-pref">
        <div className="profile-pref__text">
          <span className="ui-title-row">
            <span className="profile-pref__name">{t("profile.theme")}</span>
            <InfoTip id="profile-theme-help" label={t("profile.theme")}>
              {t("profile.themeHelp")}
            </InfoTip>
          </span>
          <span className="profile-pref__synced">
            <Cloud size={13} aria-hidden="true" />
            {t("profile.synced")}
          </span>
        </div>
        <div className="profile-pref__control">
          <SegmentedControl
            label={t("profile.theme")}
            value={preference}
            onChange={setPreference}
            options={[
              { value: "light", label: t("profile.themeLight"), icon: Sun },
              { value: "dark", label: t("profile.themeDark"), icon: Moon },
              { value: "system", label: t("admin.general.themeOption.system"), icon: Monitor },
            ]}
            testId="profile-theme"
          />
        </div>
      </div>
    </section>
  );
}
