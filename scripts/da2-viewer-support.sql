BEGIN;
GRANT UPDATE(mail_status,mail_error) ON community.web_support_tickets,community.web_support_ticket_messages
 TO da2_community_app;
COMMIT;
