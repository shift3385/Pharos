import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { Invitee } from "../api/workspacesApi";

/** A person in «Nombre o correo»: an account of the server, or what was
 *  typed (a name or an e-mail). */
export type Person =
  { kind: "account"; invitee: Invitee } | { kind: "text"; text: string };

/** How long after the last key the server is asked, and from how many
 *  characters (NC-11; the server refuses shorter ones too). */
export const SEARCH_DEBOUNCE_MS = 300;
export const SEARCH_MIN = 3;
export const PEOPLE_MAX = 20;

const keyOf = (p: Person) =>
  p.kind === "account" ? `u:${p.invitee.userId}` : `t:${p.text.toLowerCase()}`;
const personLabel = (p: Person) =>
  p.kind === "account" ? p.invitee.name : p.text;

/**
 * «Nombre o correo» (NC-11, NC-12; docs/bocetos/0.6.0-invitaciones.html §1):
 * people as chips. Typing three letters or more suggests accounts of the
 * connected server (a few, after a short pause); Enter or a comma turns what
 * was typed into a person without an account; Backspace on an empty field
 * takes the last one away. A combobox with a listbox (WAI-ARIA 1.2).
 */
export function PeopleField({
  id,
  describedBy,
  people,
  onChange,
  text,
  onText,
  search,
  disabled,
}: {
  id: string;
  describedBy?: string;
  people: Person[];
  onChange: (next: Person[]) => void;
  /** What is being typed, so «Invitar» can count it too. */
  text: string;
  onText: (text: string) => void;
  search: (q: string) => Promise<Invitee[]>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [found, setFound] = useState<Invitee[]>([]);
  const [active, setActive] = useState(-1);
  const asked = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  const chosen = new Set(people.map(keyOf));
  const shown = found.filter((f) => !chosen.has(`u:${f.userId}`));
  const open = shown.length > 0 && text.trim().length >= SEARCH_MIN;

  useEffect(() => {
    const q = text.trim();
    const n = ++asked.current;
    if (q.length < SEARCH_MIN) {
      setFound([]);
      return;
    }
    const timer = setTimeout(() => {
      search(q)
        .then((list) => {
          if (n === asked.current) {
            setFound(list);
            setActive(-1);
          }
        })
        // Too many searches, or a server without it: no suggestions.
        .catch(() => n === asked.current && setFound([]));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, search]);

  function add(p: Person) {
    if (people.length >= PEOPLE_MAX) return;
    if (!chosen.has(keyOf(p))) onChange([...people, p]);
    onText("");
    setFound([]);
    setActive(-1);
    input.current?.focus();
  }

  function addTyped(): boolean {
    const typed = text.trim().replace(/,+$/, "").trim();
    if (!typed) return false;
    add({ kind: "text", text: typed });
    return true;
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" && shown.length) {
      e.preventDefault();
      setActive((a) => (a + 1) % shown.length);
    } else if (e.key === "ArrowUp" && shown.length) {
      e.preventDefault();
      setActive((a) => (a <= 0 ? shown.length - 1 : a - 1));
    } else if (e.key === "Enter") {
      if (open && active >= 0) {
        e.preventDefault();
        add({ kind: "account", invitee: shown[active] });
      } else if (addTyped()) {
        e.preventDefault();
      }
    } else if (e.key === ",") {
      e.preventDefault();
      addTyped();
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setFound([]);
    } else if (e.key === "Backspace" && !text && people.length) {
      onChange(people.slice(0, -1));
    }
  }

  return (
    <div className="ws-people">
      <div className="ws-people__box" onClick={() => input.current?.focus()}>
        {people.length > 0 && (
          <ul
            className="ws-people__chips"
            aria-label={t("workspaces.invite.people")}
          >
            {people.map((p) => (
              <li
                key={keyOf(p)}
                className={
                  p.kind === "account" ? "ws-chip ws-chip--account" : "ws-chip"
                }
                data-testid="invite-chip"
                data-kind={p.kind}
              >
                <span className="ws-chip__label">
                  {personLabel(p)}
                  {p.kind === "account" && (
                    <span className="ws-chip__email"> · {p.invitee.email}</span>
                  )}
                </span>
                <button
                  type="button"
                  className="ws-chip__remove"
                  aria-label={t("workspaces.invite.removePerson", {
                    name: personLabel(p),
                  })}
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(people.filter((x) => keyOf(x) !== keyOf(p)));
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={input}
          id={id}
          className="ws-people__input"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-describedby={describedBy}
          aria-activedescendant={
            open && active >= 0 ? `${listId}-${active}` : undefined
          }
          autoComplete="off"
          value={text}
          maxLength={200}
          disabled={disabled || people.length >= PEOPLE_MAX}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={onKey}
          data-testid="invite-people"
        />
      </div>
      <ul
        id={listId}
        role="listbox"
        className="ws-people__list"
        aria-label={t("workspaces.invite.suggestions")}
        hidden={!open}
        data-testid="invite-suggestions"
      >
        {open &&
          shown.map((f, i) => (
            <li
              key={f.userId}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={
                i === active
                  ? "ws-people__option ws-people__option--active"
                  : "ws-people__option"
              }
              // Keep the focus in the field (mousedown), pick on click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add({ kind: "account", invitee: f })}
              data-testid="invite-suggestion"
            >
              <span className="ws-people__name">{f.name}</span>
              <span className="ws-people__email">{f.email}</span>
            </li>
          ))}
      </ul>
    </div>
  );
}
