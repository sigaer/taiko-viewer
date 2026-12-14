import { defineEventHandler, setResponseStatus, getRequestURL, setHeader } from 'h3';
import { retiredAnnualPath } from '../../utils/annualRetirement.ts';

export default defineEventHandler((event) => {
  if (!retiredAnnualPath(getRequestURL(event).pathname, event.method)) return;
  setHeader(event, 'cache-control', 'private, no-store');
  setResponseStatus(event, 410);
  return { code: 'ANNUAL_2025_RETIRED', message: '虹2025版本报告已下线' };
});
