/** Where the SimForge API is. Built with an empty address, the site only shows the recorded race. */
export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

/** GET, or POST when there is something to send. Throws an Error that can be shown to a person. */
export async function call<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API + path, body === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    throw new Error("The simulator’s server is not answering. Check that it is running, then try again.");
  }
  const answer = await response.json().catch(() => null);
  if (!response.ok) throw new Error(answer?.detail ?? `The server answered with error ${response.status}.`);
  return answer;
}
