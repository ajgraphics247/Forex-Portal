import type { Metadata } from 'next';
import {cache,type CSSProperties} from 'react';
import './globals.css';
import {publicBrand} from '../lib/public-brand.mjs';
import {BrandProvider} from './components/Branding';
import {defaults,favicon,theme,type Brand} from './brand';
export const dynamic='force-dynamic';
const getBrand=cache(async():Promise<Brand>=>{
 try{return await publicBrand('aj_brand')||defaults}catch{return defaults}
});
export async function generateMetadata():Promise<Metadata>{
 const b=await getBrand();
 return {title:b.company+' | Client Workspace',description:b.company+' forex account management, client and administrator workspaces.',icons:{icon:favicon(b)}};
}
export default async function RootLayout({children}:{children:React.ReactNode}){
 const b=await getBrand();
 return <html lang="en" style={theme(b.color) as CSSProperties}><body><BrandProvider value={b}>{children}</BrandProvider></body></html>
}
