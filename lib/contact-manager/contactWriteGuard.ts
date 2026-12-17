export const OPEN_CONTACT_STATUS_FILTER =
  "status.is.null,status.not.match.^[[:space:]]*stop_contact[[:space:]]*$";

export const OPEN_CONTACT_REASON_FILTER =
  "do_not_contact_reason.is.null,do_not_contact_reason.match.^[[:space:]]*$";

export function keepOpenContact<T extends { or: (filters: string) => T }>(query: T): T {
  return query
    .or("do_not_contact.is.null,do_not_contact.eq.false")
    .or(OPEN_CONTACT_STATUS_FILTER)
    .or(OPEN_CONTACT_REASON_FILTER);
}
