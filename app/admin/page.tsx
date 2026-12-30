import {redirect} from 'next/navigation';
// Preserve old bookmarks, but all authenticated workspaces use the same portal URL.
export default function LegacyWorkspacePage(){redirect('/')}
