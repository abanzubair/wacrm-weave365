-- 075_search_contacts_by_tags.sql
-- Extends filter_contacts_by_tags so:
--   1. Passing an empty/null p_tag_ids searches across all contacts (so the main
--      Contacts search box can match tag names and company even without a tag
--      chip selected).
--   2. p_search matches contact name, company, phone, email, or any linked tag name.
-- Keeps the exact 5-argument signature expected by supabase/ci/verify-schema.sql.

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids uuid[],
  p_search text DEFAULT NULL::text,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0,
  p_phone_pattern text DEFAULT NULL::text
)
RETURNS TABLE(contact contacts, total_count bigint)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  WITH matched AS (
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    WHERE (
        p_tag_ids IS NULL
        OR cardinality(p_tag_ids) = 0
        OR EXISTS (
          SELECT 1
          FROM contact_tags ct
          WHERE ct.contact_id = c.id
            AND ct.tag_id = ANY(p_tag_ids)
        )
      )
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.company ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
        OR EXISTS (
          SELECT 1
          FROM contact_tags ct2
          JOIN tags t2 ON t2.id = ct2.tag_id
          WHERE ct2.contact_id = c.id
            AND t2.name ILIKE '%' || p_search || '%'
        )
      )
      AND (p_phone_pattern IS NULL OR c.phone_normalized LIKE p_phone_pattern)
  ),
  page AS (
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$function$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT) TO authenticated;
