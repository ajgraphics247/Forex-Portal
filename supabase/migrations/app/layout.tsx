import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
 title:'AJ Portal | Client Workspace',
 description:'AJ Portal forex account management, client and administrator workspaces.',
 icons:{icon:'/favicon.svg'}
};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
