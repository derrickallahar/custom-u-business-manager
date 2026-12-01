import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';
import * as PDFLib from 'npm:pdf-lib@1.17.1';
import {renderPayslip} from './pdf.mjs';
import {logoBase64} from './logo.mjs';
import {createHandler} from './handler.mjs';
Deno.serve(createHandler({env:key=>Deno.env.get(key),fetch,render:statement=>renderPayslip(statement,PDFLib,Uint8Array.from(atob(logoBase64),c=>c.charCodeAt(0)),fontkit)}));
