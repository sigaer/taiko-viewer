import { retiredAnnualPath } from '../utils/annualRetirement';

export default defineNuxtRouteMiddleware((to) => {
  if (retiredAnnualPath(to.path)) {
    return abortNavigation(createError({ statusCode: 410, statusMessage: 'Nijiiro 2025 report retired' }));
  }
});
