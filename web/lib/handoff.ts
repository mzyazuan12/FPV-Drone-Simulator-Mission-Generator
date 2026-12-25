const KEY = "brief";

/** Carries a description from the home page to the workshop. It is not in the address, so a link cannot start work. */
export const giveBrief = (brief: string) => sessionStorage.setItem(KEY, brief);

export function takeBrief() {
  const brief = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  return brief;
}
