-- Removes the sample catalogue once an installation switches to TMDB (PLAN S23).
-- Deletes every demo sandbox and the demo cast (the next demo recreates both),
-- then the sample titles. One statement, so it all happens or none of it does.
-- It refuses when a real account holds anything that points at a sample title.
-- Run with the server already in live mode:
--   psql -v ON_ERROR_STOP=1 -f scripts/purge-fixtures.sql "$DATABASE_URL"
do $$
declare
	held bigint;
begin
	with sample as (select id from titles where source = 'fixture'),
	real as (
		select u.id from "user" u
		left join user_profile p on p.user_id = u.id
		where p.kind is null or p.kind not in ('demo', 'cast')
	)
	select
		(select count(*) from user_titles x where x.title_id in (select id from sample) and x.user_id in (select id from real))
		+ (select count(*) from reviews x where x.title_id in (select id from sample) and x.user_id in (select id from real))
		+ (select count(*) from list_items x join lists l on l.id = x.list_id where x.title_id in (select id from sample) and l.user_id in (select id from real))
		+ (select count(*) from import_items x join import_jobs j on j.id = x.job_id where x.title_id in (select id from sample) and j.user_id in (select id from real))
		+ (select count(*) from parties x where x.title_id in (select id from sample) and x.host_id in (select id from real))
	into held;
	if held > 0 then
		raise exception 'real accounts hold % rows that point at sample titles; nothing was removed', held;
	end if;

	delete from "user" where id in (select user_id from user_profile where kind in ('demo', 'cast'));
	delete from titles where source = 'fixture';
end
$$;
