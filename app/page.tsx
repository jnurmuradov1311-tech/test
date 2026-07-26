import Dashboard from "./dashboard";
import { getChatGPTUser, requireChatGPTUser } from "./chatgpt-auth";

export const dynamic = "force-dynamic";

export default async function Home() {
  const signedIn = await getChatGPTUser();
  const user = signedIn ?? (process.env.NODE_ENV === "development"
    ? { displayName: "Javoxir Nurmurodov", fullName: "Javoxir Nurmurodov", email: "jnurmuradov1311@gmail.com" }
    : await requireChatGPTUser("/"));
  return <Dashboard identity={{ name: user.displayName, email: user.email }} />;
}
