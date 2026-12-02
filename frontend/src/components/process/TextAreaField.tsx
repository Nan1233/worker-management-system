import ProcessFieldFrame from "./ProcessFieldFrame";

type Props = {

    label: string;

    name: string;

    value: string;

    onChange: (
        e: React.ChangeEvent<HTMLTextAreaElement>
    ) => void;

};

function TextAreaField({

    label,

    name,

    value,

    onChange,

}: Props) {

    return (

        <ProcessFieldFrame label={label}>

            <textarea
                rows={4}
                name={name}
                value={value}
                onChange={onChange}
            />

        </ProcessFieldFrame>

    );

}

export default TextAreaField;