/** The access request's fields and its checks (the form: pages/landing/GetStartedPage.tsx). */
export type Field = 'organisation' | 'type' | 'name' | 'email';
export interface Request {
  organisation: string;
  type: '' | 'employer' | 'bank' | 'other';
  name: string;
  email: string;
  phone: string;
  message: string;
}
export const EMPTY_REQUEST: Request = {
  organisation: '',
  type: '',
  name: '',
  email: '',
  phone: '',
  message: '',
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The problems of a request, in form order. */
export function requestProblems(request: Request): Field[] {
  const problems: Field[] = [];
  if (!request.organisation.trim()) problems.push('organisation');
  if (!request.type) problems.push('type');
  if (!request.name.trim()) problems.push('name');
  if (!EMAIL.test(request.email.trim())) problems.push('email');
  return problems;
}
