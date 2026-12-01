import { requireAccountUser } from '~/server/utils/account';
import { feedbackRequest } from '~/server/services/recommendation-feedback';
import { feedbackHandler } from '~/server/services/recommendation-feedback/http';

export default feedbackHandler('feedback', true, requireAccountUser, feedbackRequest);
