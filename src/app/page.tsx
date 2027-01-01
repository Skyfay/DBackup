import { redirect } from "next/navigation";
import { LoginPage } from "@/components/pages/login-page";
import { loginPage } from "@/server/pages/login";

interface HomeProps {
    searchParams: Promise<{ next?: string | string[] }>;
}

/** The login page, sent whole with the document. */
export default async function Home({ searchParams }: HomeProps) {
    const answer = await loginPage(await searchParams);
    if (!answer.props) redirect(answer.goTo ?? "/dashboard");
    return <LoginPage initial={answer.props} />;
}
