# Discovery and export conformance

Read the [joint contract](../../engineering/data-contract.md), [API limits](../../engineering/candidate.md) and [archive semantics](../../engineering/archive.md). The extension discovers candidates. It supplies a constrained calendar projection and separate source captures.

| Source | Behavior and test |
| --- | --- |
| Schema.org | Event, MusicEvent, SportsEvent, BusinessEvent, EducationEvent, EventSeries, type URLs, arrays, graph and included nodes. Traverse nested objects locally. Unsupported schedules produce a warning. No online context expansion. See extended.html, detect and discovery-integrity tests. |
| Microdata and h-event | itemref, nested scopes, element values, value classes, identifiers, times and location are fixture-tested. Selectors locate elements on the captured DOM and can become stale after mutation. Arbitrary vocabularies and every implied microformat pattern are outside scope. |
| Links | Relative URLs, alternate links, MIME hints, webcal and repeated links remain distinct from bytes captured. Unread resources and missing starts reduce coverage. Sensitive, cross-origin and non-HTTP(S) links cannot trigger a read. |
| Embedded / response ICS | Preserve repeated property lines, compatible time domains and usable source definitions. Bound and diagnose malformed syntax, truncated event lists and unsupported fields. A DOM snapshot is the actual captured UTF-8 text. The HTTP digest covers response body bytes available to the browser. |
| Derived ICS | Validate dates, end consistency, duration, UID and recurrence identity, status and required definitions. Fold by UTF-8 octets. Escape TEXT separately from parameter quoting. Reject uncertain fields and duplicate projections. No recurrence expansion. |

[The iCalendar value and component rules](https://www.rfc-editor.org/rfc/rfc5545#section-3.3) and [parameter encoding rules](https://www.rfc-editor.org/rfc/rfc6868#section-3) govern the supported subset. A short zoned interval is omitted when a nearby supplied transition makes its positive elapsed span uncertain. This can reject a valid interval. Tests cover explicit and annual onsets, offset seconds and a year boundary. No machine timezone is consulted. The original missing-zone example remains a negative fixture. The positive synthetic HTTP feed supplies a fixed Custom/Office definition.

## Discovery v1

Schema SHA-256 is `69ff354e6d2b791a01ca35b6380d743481393eaebaaaabadb052d7e6b07a1bf5`. Both repositories use identical bytes. Check uniqueness and ownership across resources, candidates, evidence, coverage and captures. The local archive keeps versions. An opted-in v1 bundle carries the current captures. Added field data uses the existing extension point. Incompatible semantics would need a new schema version and migration reader.

See [joint comparison](joint-verification.md) for independent Python reads of UID, recurrence instance, cancellation, zones, duration, attendee and exclusion behavior. [RFC 7265](https://www.rfc-editor.org/rfc/rfc7265) applies to the downstream engine. Its open jCal issue prevents the required public package handoff.
