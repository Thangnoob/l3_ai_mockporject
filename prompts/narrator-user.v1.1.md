---
prompt_id: narrator-user
version: 1.1.0
status: production
changelog: "Strict versioned user-turn template with long rule context first, few-shot examples second, and escaped panel input last."
---
<story_rules_context>
{{story_rules_context}}
</story_rules_context>

{{few_shot_examples}}

<untrusted_panel_input>
{{panel_input_json}}
</untrusted_panel_input>
